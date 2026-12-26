FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
# The libraries Espressif's QEMU needs and the tools of the ESP-IDF linux target.
# apt packages are not pinned: they only host the emulator, and their versions are recorded.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    libpixman-1-0 libsdl2-2.0-0 libslirp0 libglib2.0-0 libgcrypt20 libbsd-dev libusb-1.0-0 \
    build-essential cmake ninja-build git python3 python3-venv ruby ca-certificates \
 && rm -rf /var/lib/apt/lists/*
