# 09 — Update the VPS with one command

**What to build:** The operator updates the VPS from their own computer with one command, and sees at the end whether the app is up. Going back to an earlier version works the same way. Nothing is built on the VPS, and it needs neither GitHub nor a login for Docker Hub. See the spec, section "Images and updates".

**Blocked by:** 08 — CI publishes tested images

**Status:** ready-for-agent

- [ ] The script is in Python like the others, needs no extra packages, and runs on Windows and Linux. It uses the existing SSH setting.
- [ ] By default it installs the latest commit of `main` on GitHub. Another version can be named. It stops before changing anything when the images of that version don't exist.
- [ ] It copies the Compose file and the deployment files of that version, not those of the working folder.
- [ ] It never copies or changes a setting or secret in the VPS's `.env`. When there is none, it stops and says what to do.
- [ ] It downloads the images, restarts what has changed without building, and waits for the health check at the public domain. If the app isn't up in time, it says so and exits with an error.
- [ ] The installed version is kept on the VPS, so that later Compose commands there use the same one.
- [ ] Postgres, the uploaded files and Caddy's certificates outlast an update.
- [ ] Tried by hand against a Linux host or virtual machine: a first installation, an update, going back, and a version that doesn't exist. The result is written into this ticket.
- [ ] The README describes how to set up a new VPS: Docker, the media folder and its owner, `.env`, SSH, the firewall, and the first installation. It says that going back doesn't undo database migrations.
