// Socket.IO gateway. Authorisation is entirely server-side: the handshake must carry a valid ACCESS token, rooms are chosen by the server
// from the authenticated user (lib/rooms.js), and clients cannot join or subscribe to anything else.
const jwt = require('jsonwebtoken'), cfg = require('../config'), rooms = require('../lib/rooms');
let io = null;
exports.init = (server, User) => {
  const { Server } = require('socket.io');
  io = new Server(server, { cors: { origin: cfg.origins, credentials: true }, pingInterval: 20000, pingTimeout: 20000, maxHttpBufferSize: 1e4 });
  io.use(async (socket, next) => {
    try {
      const payload = jwt.verify(String((socket.handshake.auth && socket.handshake.auth.token) || ''), cfg.jwt.accessSecret);
      const user = await User.findById(payload.id).select('name role status');
      if (!user || user.status !== 'active') throw new Error('inactive');
      socket.data.user = user; socket.data.exp = payload.exp * 1000; next();
    } catch (e) { next(new Error('unauthorized')); }
  });
  io.on('connection', socket => {
    rooms.roomsFor(socket.data.user).forEach(r => socket.join(r));
    // access tokens are short-lived: drop the connection when the token expires; the client reconnects with a fresh token
    const t = setTimeout(() => socket.disconnect(true), Math.max(1000, socket.data.exp - Date.now())); t.unref && t.unref();
    socket.on('disconnect', () => clearTimeout(t));
    socket.emit('ready', { user: String(socket.data.user._id) });
  });
  return io;
};
exports.emitToUser = (id, event, payload) => { if (io) io.to(rooms.userRoom(id)).emit(event, payload); };
exports.emitToStaff = (event, payload) => { if (io) io.to('staff').emit(event, payload); };
exports.disconnectUser = async id => { if (io) (await io.in(rooms.userRoom(id)).fetchSockets()).forEach(s => s.disconnect(true)); };
exports.connections = () => (io ? io.engine.clientsCount : 0);
