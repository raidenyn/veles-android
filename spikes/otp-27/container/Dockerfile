FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
# The libraries the Android emulator needs, and the Bluetooth host of the watch's radio side.
# apt packages are not pinned: they only host the emulator.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    ca-certificates libasound2t64 libdbus-1-3 libfontconfig1 libgl1 libnss3 libpulse0 libx11-6 \
    libx11-xcb1 libxcb-cursor0 libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 libxi6 \
    libxkbfile1 libxrandr2 libxrender1 libxtst6 libice6 libsm6 libxkbcommon-x11-0 libxcb-icccm4 \
    libxcb-image0 libxcb-keysyms1 libxcb-render-util0 libxcb-xinerama0 libxshmfence1 libdrm2 \
    libgbm1 python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/link \
 && /opt/link/bin/pip install --no-cache-dir --require-hashes -r /tmp/requirements.txt
