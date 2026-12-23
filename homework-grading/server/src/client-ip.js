import net from 'node:net';

export function clientIp(req){
  const remote=req.socket.remoteAddress||'';
  const fromNginx=/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(remote)?req.get('x-real-ip'):null;
  return fromNginx&&net.isIP(fromNginx)?fromNginx:net.isIP(remote)?remote:'127.0.0.1';
}
