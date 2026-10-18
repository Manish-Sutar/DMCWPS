// Socket rooms are decided ONLY by the server from the authenticated user, never from a client request.
exports.roomsFor = user => (!user ? [] : [`user:${user._id}`, ...(user.role === 'admin' ? ['staff', 'admins'] : user.role === 'officer' ? ['staff'] : [])]);
exports.userRoom = id => `user:${id}`;
exports.canJoin = (user, room) => exports.roomsFor(user).includes(room);
