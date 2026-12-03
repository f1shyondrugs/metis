FROM node:22.16.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates firefox-esr fonts-dejavu-core novnc socat x11vnc xterm xvfb xauth \
    && rm -rf /var/lib/apt/lists/*
COPY desktop.sh /usr/local/bin/enrollment-desktop
COPY open-browser.sh /opt/enrollment/bin/xdg-open
RUN ln -s xdg-open /opt/enrollment/bin/x-www-browser \
    && chmod 0755 /usr/local/bin/enrollment-desktop /opt/enrollment/bin/xdg-open
ENTRYPOINT ["/usr/bin/timeout", "--kill-after=5s", "330s", "/usr/local/bin/enrollment-desktop"]
