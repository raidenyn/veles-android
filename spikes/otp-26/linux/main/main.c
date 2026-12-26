#include <stdio.h>
#include <stdlib.h>

#include "esp_idf_version.h"

extern int otp26_spike_run(const char *idf_version);

void app_main(void)
{
    int result = otp26_spike_run(IDF_VER);
    fflush(stdout);
    exit(result);
}
