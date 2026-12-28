# veles: toolbar.applescript
# ROOT COUNT : real clicks on the pinned toolbar button of the test Chrome.
on findButton(element, depth)
    tell application "System Events"
        set children to {}
        try
            set children to UI elements of element
        end try
        repeat with child in children
            set childRole to ""
            set label to ""
            try
                set childRole to role of child
                set label to (description of child as string) & " " & (name of child as string)
            end try
            if childRole is in {"AXButton", "AXPopUpButton", "AXMenuButton"} and label contains "Veles OTP" then return child
            if childRole is not "AXWebArea" and depth < 9 then
                set found to my findButton(child, depth + 1)
                if found is not missing value then return found
            end if
        end repeat
    end tell
    return missing value
end findButton

on run argv
    set root to item 1 of argv
    set clicks to (item 2 of argv) as integer
    set found to do shell script "ps -axo pid=,command= | grep -F -- " & quoted form of ("--user-data-dir=" & root & "/profile") & " | grep -v -e --type= -e grep | awk '{print $1}' | head -1"
    tell application "System Events"
        set testChrome to first process whose unix id is (found as integer)
        set frontmost of testChrome to true
        delay 1
        set button_ to missing value
        repeat with browserWindow in windows of testChrome
            set button_ to my findButton(browserWindow, 0)
            if button_ is not missing value then exit repeat
        end repeat
        if button_ is missing value then error "the toolbar button was not found"
        set {x, y} to position of button_
        set {width_, height_} to size of button_
        repeat clicks times
            click at {x + (width_ div 2), y + (height_ div 2)}
            delay 0.1
        end repeat
    end tell
end run
