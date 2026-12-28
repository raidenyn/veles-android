// Switches or reads the Bluetooth radio of the Mac and writes "on" or "off" to a result file.
// It runs only inside the approved test app, started by `open -n -W`; outside it macOS asks for a permission and the
// program hangs. Build: clang -O2 -framework IOBluetooth -o radio radio.c
#include <stdio.h>
#include <string.h>
#include <unistd.h>

extern int IOBluetoothPreferenceGetControllerPowerState(void);
extern void IOBluetoothPreferenceSetControllerPowerState(int state);

int main(int argc, char **argv) {
    if (argc != 3) return 2;
    int want = strcmp(argv[1], "on") == 0 ? 1 : strcmp(argv[1], "off") == 0 ? 0 : -1;
    if (want < 0 && strcmp(argv[1], "read") != 0) return 2;
    if (want >= 0) {
        IOBluetoothPreferenceSetControllerPowerState(want);
        for (int i = 0; i < 100 && IOBluetoothPreferenceGetControllerPowerState() != want; i++) usleep(100000);
    }
    char temporary[1024];
    if (snprintf(temporary, sizeof temporary, "%s.tmp", argv[2]) >= (int)sizeof temporary) return 2;
    FILE *out = fopen(temporary, "w");
    if (out == NULL) return 1;
    fputs(IOBluetoothPreferenceGetControllerPowerState() ? "on\n" : "off\n", out);
    if (fclose(out) != 0 || rename(temporary, argv[2]) != 0) return 1;
    return 0;
}
