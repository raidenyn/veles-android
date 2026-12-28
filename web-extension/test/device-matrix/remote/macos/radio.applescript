# veles: radio.applescript
# on|off|read : the switch at the top of the Bluetooth settings pane.
on run argv
    set want to item 1 of argv
    do shell script "open 'x-apple.systempreferences:com.apple.BluetoothSettings'"
    delay 2
    tell application "System Events" to tell process "System Settings"
        set toggle to missing value
        repeat with element in (get entire contents of window 1)
            try
                if (class of element as string) is "checkbox" then
                    set toggle to element
                    exit repeat
                end if
            end try
        end repeat
        set now to value of toggle as integer
        if (want is "on" and now is 0) or (want is "off" and now is 1) then click toggle
        delay 1
        if (value of toggle as integer) is 1 then return "result on"
        return "result off"
    end tell
end run
