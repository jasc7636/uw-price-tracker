# 08 — CI publishes tested images

**What to build:** Every commit on `main` that passes all tests can be installed without building it. Its two images, the server with the web app and the worker, are public on Docker Hub. See the spec, section "Images and updates".

**Blocked by:** None — can start immediately. The operator first has to create a Docker Hub account with two public repositories, and store its name and an access token (read and write) in GitHub.

**Status:** ready-for-agent

- [ ] The images are uploaded only for `main`, and only after all other jobs have passed. They are the same ones that the smoke test ran, not built again.
- [ ] Their tag is the commit.
- [ ] Pull requests, also from forks, pass without the token and never get it.
- [ ] CI fails if an image has a `.env` file in it.
- [ ] Compose names both images, with the tag as a setting. Building and starting locally with one command works as before, without a Docker Hub account.
- [ ] Both images can be downloaded without logging in.
- [ ] The README says how the images are made, and which secrets GitHub needs.
