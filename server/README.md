# Jangkau connection server

A PeerJS server that lets Jangkau computers find each other. It sees which IDs are online and who connects to whom, and it relays the WebRTC setup messages. Screens, input, clipboard and files never pass through it.

## Run it

With Docker:

```sh
docker build -t jangkau-server .
docker run -d --restart unless-stopped -p 9000:9000 jangkau-server
```

Without Docker (Node.js 20 or newer):

```sh
npm ci --omit=dev
node index.js
```

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `9000` | Port to listen on |
| `PEER_PATH` | `/jangkau` | URL path; the app's *Path* setting must match |
| `PEER_KEY` | `peerjs` | The app's *Key* setting must match |
| `PROXIED` | unset | Set to `1` behind a reverse proxy |
| `CONCURRENT_LIMIT` | `5000` | Most computers online at once |

## HTTPS

The app connects with HTTPS/WSS by default. A minimal Caddy setup:

```
peer.example.com {
    reverse_proxy localhost:9000
}
```

Run the server with `PROXIED=1` behind a proxy.

## Point the app at it

On every computer: Settings → Connection server → *My own server*, then host `peer.example.com`, port `443`, path `/jangkau`, key `peerjs`, HTTPS on. Computers on different servers cannot reach each other.
