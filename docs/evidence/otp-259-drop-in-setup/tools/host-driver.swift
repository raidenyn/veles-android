import Foundation
// args: log attempts gapSeconds. Drives the real host beside this executable over its stdio.
let a = CommandLine.arguments
let out = FileHandle(forWritingAtPath: a[1])!, attempts = Int(a[2])!, gap = Double(a[3])!
let t0 = Date()
func log(_ s: String) { out.write(String(format: "%7.2f %@\n", Date().timeIntervalSince(t0), s).data(using: .utf8)!) }
let host = Process(), i = Pipe(), o = Pipe()
host.executableURL = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("veles-host-under-test")
host.arguments = ["chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/"]
host.standardInput = i; host.standardOutput = o
host.terminationHandler = { p in log("host exit \(p.terminationStatus)"); exit(0) }
let ep = Pipe(); host.standardError = ep; ep.fileHandleForReading.readabilityHandler = { h in let d = h.availableData; if !d.isEmpty { for l in String(decoding: d, as: UTF8.self).split(separator: "\n") { log("  " + l) } } }
try! host.run()
var rid = 0
func send(_ type: String, _ f: [String: Any]) {
  rid += 1; var m: [String: Any] = ["envelope_version": 1, "type": type, "request_id": "r\(rid)"]
  if type != "hello" { m["api_version"] = 1 }
  m.merge(f) { $1 }; let d = try! JSONSerialization.data(withJSONObject: m); var n = UInt32(d.count).littleEndian
  i.fileHandleForWriting.write(Data(bytes: &n, count: 4) + d); log("> \(type) r\(rid)") }
var hint: String?, tries = 0, scan = ""
func attempt() { if tries >= attempts { send("shutdown", [:]); return }; tries += 1; send("connect", ["platform_hint": hint!]) }
func on(_ m: [String: Any]) {
  let t = m["type"] as! String
  if t == "device_found" && hint != nil { return }
  log("< \(t) " + ["request_id", "code", "stage", "recoverability", "status"].compactMap { k in m[k].map { "\(k)=\($0)" } }.joined(separator: " "))
  switch t {
  case "ready": send("start_scan", ["service_uuid": "8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51"])
  case "scan_state": if let s = m["scan_handle"] as? String, m["status"] as? String == "started" { scan = s }
  case "device_found": hint = m["platform_hint"] as? String; send("stop_scan", ["scan_handle": scan]); attempt()
  case "connected": log("CONNECTED on attempt \(tries)"); DispatchQueue.main.asyncAfter(deadline: .now() + 1) { send("shutdown", [:]) }
  case "error": if tries > 0 && scan != "" { DispatchQueue.main.asyncAfter(deadline: .now() + gap) { attempt() } }
  default: break } }
Thread.detachNewThread {
  let r = o.fileHandleForReading
  while true { let h = r.readData(ofLength: 4); if h.count < 4 { return }
    let n = Int(h[0]) | Int(h[1]) << 8 | Int(h[2]) << 16; let b = r.readData(ofLength: n)
    let m = try! JSONSerialization.jsonObject(with: b) as! [String: Any]; DispatchQueue.main.async { on(m) } } }
send("hello", ["api_versions": [1]])
DispatchQueue.main.asyncAfter(deadline: .now() + 70) { log("driver limit"); host.terminate() }
RunLoop.main.run()
