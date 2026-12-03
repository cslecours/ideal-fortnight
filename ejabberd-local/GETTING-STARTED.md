# Get an XMPP Server running locally

#### Prerequisites : 
- Brew
- [Apple `container`](https://github.com/apple/container) or Docker


## Initial Setup : 
Do this to setup your ejabberd instance

Add the following into your `/etc/hosts` file

```
127.0.0.1       ideal-fortnight.example
127.0.0.1       conference.ideal-fortnight.example
127.0.0.1       proxy.ideal-fortnight.example
127.0.0.1       pubsub.ideal-fortnight.example
127.0.0.1       upload.ideal-fortnight.example
```

- Run `./make-certs.sh` to create your `.certs` folder
- If using Apple `container`, make sure the runtime service is started:
  ```bash
  container system start
  ```
- Pull the image:
  ```bash
  # Apple container
  container image pull ghcr.io/processone/ejabberd

  # or Docker
  docker pull ghcr.io/processone/ejabberd
  ```
- Start the server from the repo root (auto-detects `container`, falling back to `docker`, or pass `container`/`docker` explicitly):
  ```bash
  npm run start-local-env
  # or explicitly:
  npm run start-local-env -- container
  npm run start-local-env -- docker
  ```
- Create your admin user while the server is running:
  ```bash
  # Apple container
  container exec -it ejabberd ejabberdctl register admin ideal-fortnight.example passw0rd

  # or Docker
  docker exec -it ejabberd ejabberdctl register admin ideal-fortnight.example passw0rd
  ```
> The name is important as the config file `ejabberd.yml` has references to `ideal-fortnight.example` domain and the `admin` user.

