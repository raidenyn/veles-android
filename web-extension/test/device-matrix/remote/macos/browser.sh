# veles: browser.sh
saved="$ROOT/clipboard.saved"
test_chrome() {
    ps -axo pid=,command= | grep -F -- "--user-data-dir=$ROOT/profile" | grep -v -e '--type=' -e grep | awk '{print $1}'
}
wait_until() {
    for _ in $(seq 1 150); do
        if eval "$1"; then return 0; fi
        sleep 0.2
    done
    return 1
}
case "$ACTION" in
    close)
        for pid in $(test_chrome); do kill -TERM "$pid"; done
        wait_until '[ -z "$(test_chrome)" ]' ;;
    start)
        arguments=()
        while IFS= read -r line; do arguments+=("$line"); done < "$ROOT/browser.args"
        gui /usr/bin/open -n -a "$BROWSER" --args "${arguments[@]}"
        wait_until '[ -n "$(test_chrome)" ]' ;;
    save)
        [ -f "$saved" ] || (umask 077; gui /usr/bin/pbpaste > "$saved")
        printf veles-cleared | gui /usr/bin/pbcopy ;;
    restore) if [ -f "$saved" ]; then gui /usr/bin/pbcopy < "$saved"; rm "$saved"; fi ;;
    compare) if [ "$(gui /usr/bin/pbpaste)" = "$VALUE" ]; then echo 'result same'; else echo 'result different'; fi ;;
esac
