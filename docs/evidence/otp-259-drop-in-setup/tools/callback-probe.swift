import CoreBluetooth
import Foundation
// args: log cycles mode(drop|double|pendingdouble)
let a = CommandLine.arguments
let out = FileHandle(forWritingAtPath: a[1])!, cycles = Int(a[2])!, mode = a[3]
let t0 = DispatchTime.now().uptimeNanoseconds
func log(_ s: String) { let ms = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1e6; out.write(String(format: "%10.1f %@\n", ms, s).data(using: .utf8)!) }
let svc = CBUUID(string: "8e400000-8f3c-4d1a-b64a-8e3c9b0d2a51")
final class P: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  var c: CBCentralManager!, p: CBPeripheral?, n = 0, cancelled = false, phase = ""
  func st(_ p: CBPeripheral) -> String { ["disconnected","connecting","connected","disconnecting"][p.state.rawValue] }
  func e(_ x: Error?) -> String { x.map { let n = $0 as NSError; return "\(n.domain)#\(n.code)" } ?? "nil" }
  func centralManagerDidUpdateState(_ c: CBCentralManager) { log("state \(c.state.rawValue)"); if c.state == .poweredOn { next() } }
  func next() { if n >= cycles { log("done"); exit(0) }; n += 1; cancelled = false; log("== cycle \(n) \(mode)")
    if let p = p { connect(p) } else { c.scanForPeripherals(withServices: [svc]) } }
  func centralManager(_ c: CBCentralManager, didDiscover x: CBPeripheral, advertisementData: [String: Any], rssi: NSNumber) { guard p == nil else { return }; p = x; x.delegate = self; c.stopScan(); log("found"); connect(x) }
  func connect(_ p: CBPeripheral) { phase = "connect"; log("connect"); c.connect(p)
    if mode == "pendingdouble" { DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(5)) { self.cancel("a"); self.cancel("b"); self.later() } }
    let m = n; DispatchQueue.main.asyncAfter(deadline: .now() + 20) { if self.n == m && !self.cancelled { log("no end in 20 s"); self.cancel("timeout"); self.later() } } }
  func cancel(_ why: String) { log("cancel(\(why)) state=\(st(p!))"); cancelled = true; c.cancelPeripheralConnection(p!) }
  func later() { DispatchQueue.main.asyncAfter(deadline: .now() + 3.2) { log("3.2 s after the cancel, state=\(self.st(self.p!))"); self.next() } }
  func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) { log("didConnect")
    if mode == "double" { DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(200)) { self.cancel("a"); self.cancel("b"); self.later() }; return }
    if mode == "pendingdouble" { return }
    phase = "services"; p.discoverServices([svc]) }
  func ended(_ why: String) { if !cancelled { cancel(why); later() } }
  func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) { log("didFailToConnect \(e(error))"); ended("fail") }
  func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) { log("didDisconnect error=\(e(error)) phase=\(phase) state=\(st(p))"); if mode == "drop" { ended("after didDisconnect") } }
  func peripheral(_ p: CBPeripheral, didDiscoverServices x: Error?) { log("didDiscoverServices error=\(e(x)) n=\(p.services?.count ?? -1) state=\(st(p))")
    if x != nil { ended("after discovery error"); return }
    if let s = p.services?.first { phase = "characteristics"; p.discoverCharacteristics(nil, for: s) } }
  func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor s: CBService, error x: Error?) { log("didDiscoverCharacteristics error=\(e(x)) n=\(s.characteristics?.count ?? -1) state=\(st(p))"); if x != nil { ended("after discovery error"); return }; phase = "discovered" }
  func peripheral(_ p: CBPeripheral, didModifyServices i: [CBService]) { log("didModifyServices \(i.count)") }
}
let d = P(); d.c = CBCentralManager(delegate: d, queue: .main); RunLoop.main.run()
