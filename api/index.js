// Vercel entrypoint: export the existing HTTP server (Express + Socket.IO)
// instead of calling listen(). Vercel serves this file as a Function at
// /api/index.js; vercel.json rewrites /init, /manage, /admin and
// /socket.io/* to it. Local/Docker runs still use `node server.js`.
module.exports = require('../server.js');
