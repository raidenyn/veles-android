# veles: setup.sh
# The test setup of this computer. Every path lies in $ROOT, which holds a marker file.
exec 2>&1
marker="$ROOT/.veles-devices"
binary="$ROOT/target/release/veles-native-host"
app_binary="$ROOT/bundle/VelesOtpDebug.app/Contents/MacOS/veles-native-host"
processes="--user-data-dir=$ROOT/profile|^$ROOT/(bundle|host2)/"
case "$ACTION" in
    exists) if [ -e "$ROOT" ]; then echo 'result yes'; else echo 'result no'; fi ;;
    prepare)
        mkdir "$ROOT"
        : > "$marker"
        echo "result $ROOT" ;;
    root) echo "result $ROOT" ;;
    unpack)
        mkdir -p "$ROOT/ext" "$ROOT/src" "$ROOT/profile/NativeMessagingHosts"
        tar -xzf "$ROOT/ext.tar.gz" -C "$ROOT/ext"
        tar -xzf "$ROOT/host.tar.gz" -C "$ROOT/src"
        echo 'result ok' ;;
    args)
        printf '%s\n' "--remote-debugging-port=$VALUE" --remote-debugging-address=127.0.0.1 \
            --enable-unsafe-extension-debugging "--user-data-dir=$ROOT/profile" \
            "--load-extension=$ROOT/ext" --no-first-run --no-default-browser-check \
            --disable-backgrounding-occluded-windows --disable-renderer-backgrounding about:blank \
            > "$ROOT/browser.args"
        echo 'result ok' ;;
    build)
        cd "$ROOT/src/native-bridge/host"
        VELES_ALLOWED_ORIGINS="chrome-extension://$VALUE/" CARGO_TARGET_DIR="$ROOT/target" \
            "$HOME/.cargo/bin/cargo" build --release --locked --bin veles-native-host 2>&1 | tail -3
        echo 'result ok' ;;
    bundle)
        # Signed by the approved identity only, from the logged-in session.
        for out in bundle host2; do
            gui /bin/bash "$ROOT/src/native-bridge/host/scripts/macos-test-bundle.sh" -b "$binary" -o "$ROOT/$out"
        done
        echo 'result ok' ;;
    check)
        for out in bundle host2; do
            app="$ROOT/$out/VelesOtpDebug.app"
            codesign --verify --strict "$app"
            got=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^designated => //p' | tr -s '[:space:]' ' ' | sed 's/ $//')
            if [ "$got" != "$VALUE" ]; then
                echo 'the designated requirement is not the accepted one'
                exit 1
            fi
        done
        echo 'result ok' ;;
    register)
        printf '{"name":"me.nagaev.veles.bridge","description":"Veles device test","path":"%s","type":"stdio","allowed_origins":["chrome-extension://%s/"]}\n' \
            "$app_binary" "$VALUE" > "$ROOT/profile/NativeMessagingHosts/me.nagaev.veles.bridge.json"
        echo 'result ok' ;;
    end)
        pkill -f -- "$processes" || true
        for _ in $(seq 1 150); do
            pgrep -f -- "$processes" > /dev/null || break
            sleep 0.2
        done
        ! pgrep -f -- "$processes" > /dev/null
        echo 'result ok' ;;
    remove)
        if [ -e "$ROOT" ]; then
            [ -f "$marker" ] || { echo 'the folder was not made by this setup'; exit 1; }
            rm -rf "$ROOT"
        fi
        echo 'result ok' ;;
esac
