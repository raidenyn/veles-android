# Holds open the moment in which Android 13 may drop the restart of a crashed app's service.
# Run it as root (`su 0 sh hold-restart.sh`) on an API 33 emulator, beside one run of
# AppEndedTest.aCrashedAppSharesAgainInANewProcess. adbd itself must not run as root: the shell of the
# tests would be root too, and could post no notification. It clears the event log.
P=${1:-me.nagaev.veles.debug}
Z=$(pidof zygote64 | cut -d" " -f1)
logcat -b events -c
until logcat -b events -d | grep -q "am_crash.*$P"; do :; done
# From here on no new process can start and report.
kill -STOP "$Z"
n=0
until logcat -b events -d | sed -n '/am_crash/,$p' | grep -q am_uid_running || [ $n -gt 60 ]; do n=$((n+1)); sleep 0.05; done
# Android computes the priority of all processes again, while the app has none that reported.
cmd activity memory-factor set MODERATE
cmd activity memory-factor set NORMAL
kill -CONT "$Z"
echo "held after $n waits"
