# veles: host.sh
manifest="$ROOT/profile/NativeMessagingHosts/me.nagaev.veles.bridge.json"
original="$ROOT/host.orig.json"
removed="$ROOT/host.removed.json"
pattern="^$ROOT/(bundle|host2)/"
now() { python3 -c 'import time; print(int(time.time() * 1000))'; }
case "$ACTION" in
    kill) pkill -9 -f "$pattern" || true; echo "result $(now)" ;;
    hosts) echo "result $(pgrep -f "$pattern" | wc -l | tr -d ' ')" ;;
    replacedHosts) echo "result $(pgrep -f "^$ROOT/host2/" | wc -l | tr -d ' ')" ;;
    clock) echo "result $(now)" ;;
    hash)
        path=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["path"])' "$manifest")
        echo "result $(shasum -a 256 "$path" | cut -d' ' -f1)" ;;
    remove) if [ -f "$manifest" ]; then mv "$manifest" "$removed"; fi ;;
    replace)
        [ -f "$original" ] || cp "$manifest" "$original"
        python3 - "$manifest" "$ROOT/host2/VelesOtpDebug.app/Contents/MacOS/veles-native-host" <<'PYTHON'
import json, sys
value = json.load(open(sys.argv[1]))
value['path'] = sys.argv[2]
json.dump(value, open(sys.argv[1], 'w'))
PYTHON
        ;;
    restore)
        if [ -f "$removed" ]; then mv "$removed" "$manifest"; fi
        if [ -f "$original" ]; then mv "$original" "$manifest"; fi ;;
esac
