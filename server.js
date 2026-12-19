require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const { Server } = require('socket.io');

const app = express();
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json());

// Optional Firebase Admin initialization if credentials are provided
let firestore = null;
if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
  try {
    const admin = require('firebase-admin');
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (!admin.apps.length) {
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    }
    firestore = admin.firestore();
    console.log('Firebase Firestore connected.');
  } catch (err) {
    console.warn('Firebase init skipped/error:', err.message);
  }
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: process.env.CORS_ORIGIN || '*',
    methods: ['GET', 'POST']
  }
});

const createDefaultState = () => ({
  maintenance: false,
  partyOpen: false,
  bg: 'default',
  adminPins: ['1234'],
  users: [
    { name: 'አበበ', email: 'abebe@gmail.com', pass: 'Strong@123', status: 'approved', note: '', lastMsgAt: 0 },
    { name: 'ከበደ', email: 'kebede@gmail.com', pass: 'Strong@123', status: 'approved', note: '', lastMsgAt: 0 },
    { name: 'ዳዊት', email: 'dawit@gmail.com', pass: 'Strong@123', status: 'pending', note: '', lastMsgAt: 0 }
  ],
  seats: Array.from({ length: 18 }, (_, i) => ({
    id: i + 1,
    locked: false,
    muted: false,
    forceMuted: false,
    occupant: null,
    occupantSocketId: null
  }))
});

let state = createDefaultState();

async function persistState() {
  if (!firestore) return;
  try {
    await firestore.collection('kora_rooms').doc('main').set({
      maintenance: state.maintenance,
      partyOpen: state.partyOpen,
      bg: state.bg,
      adminPins: state.adminPins,
      users: state.users,
      seats: state.seats.map(({ occupantSocketId, ...rest }) => rest),
      updatedAt: Date.now()
    });
  } catch (err) {
    console.error('Firestore persist error:', err.message);
  }
}

async function loadInitialState() {
  if (!firestore) return;
  try {
    const doc = await firestore.collection('kora_rooms').doc('main').get();
    if (doc.exists) {
      const data = doc.data();
      state = {
        ...createDefaultState(),
        ...data,
        seats: (data.seats && data.seats.length === 18)
          ? data.seats.map(s => ({ ...s, occupantSocketId: null }))
          : createDefaultState().seats
      };
      console.log('Loaded initial state from Firestore.');
    }
  } catch (err) {
    console.error('Firestore load error:', err.message);
  }
}

function publicState() {
  return {
    maintenance: state.maintenance,
    partyOpen: state.partyOpen,
    bg: state.bg,
    users: state.users.map(({ pass, ...u }) => u),
    seats: state.seats.map(({ occupantSocketId, ...s }) => s)
  };
}

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'kora-meeting-backend', partyOpen: state.partyOpen, maintenance: state.maintenance });
});

app.get('/api/state', (req, res) => {
  res.json(publicState());
});

io.on('connection', (socket) => {
  socket.emit('state:sync', publicState());

  // Admin PIN verification
  socket.on('admin:login', ({ pin }, cb) => {
    const ok = state.adminPins.includes(String(pin || '').trim());
    if (typeof cb === 'function') cb({ ok });
    if (ok) {
      socket.data.isAdmin = true;
      socket.emit('state:sync', publicState());
    }
  });

  // Member registration
  socket.on('member:register', ({ name, email, pass }, cb) => {
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(pass || '');

    if (!cleanName || !cleanEmail.endsWith('@gmail.com')) {
      return cb && cb({ ok: false, error: 'እባክዎ ስም እና ትክክለኛ Gmail ያስገቡ።' });
    }
    if (cleanPass.length < 8 || !/[A-Za-z]/.test(cleanPass) || !/\d/.test(cleanPass)) {
      return cb && cb({ ok: false, error: 'Strong Password ያስገቡ (ቢያንስ 8 ፊደላት እና ቁጥር)።' });
    }
    if (state.users.some(u => u.email === cleanEmail)) {
      return cb && cb({ ok: false, error: 'ይህ Gmail አስቀድሞ ተመዝግቧል።' });
    }

    state.users.push({
      name: cleanName,
      email: cleanEmail,
      pass: cleanPass,
      status: 'pending',
      note: '',
      lastMsgAt: 0
    });
    persistState();
    io.emit('state:sync', publicState());
    cb && cb({ ok: true });
  });

  // Member login
  socket.on('member:login', ({ email, pass }, cb) => {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const u = state.users.find(x => x.email === cleanEmail && x.pass === pass);
    if (!u) return cb && cb({ ok: false, error: 'የተሳሳተ Gmail ወይም Password ነው።' });
    if (u.status === 'pending') return cb && cb({ ok: false, error: 'መለያዎ በ Pending ላይ ነው። አድሚን ሲፈቅድ ይገባሉ።' });

    socket.data.user = { name: u.name, email: u.email };
    cb && cb({ ok: true, user: { name: u.name, email: u.email, status: u.status } });
  });

  // Admin approve member
  socket.on('admin:approve', ({ email }) => {
    const u = state.users.find(x => x.email === email);
    if (u) {
      u.status = 'approved';
      persistState();
      io.emit('state:sync', publicState());
    }
  });

  // Party toggle & Maintenance & Background & Add PIN
  socket.on('admin:toggleParty', () => {
    state.partyOpen = !state.partyOpen;
    persistState();
    io.emit('state:sync', publicState());
  });

  socket.on('admin:toggleMaintenance', () => {
    state.maintenance = !state.maintenance;
    persistState();
    io.emit('state:sync', publicState());
  });

  socket.on('admin:setBg', ({ bg }) => {
    state.bg = bg || 'default';
    persistState();
    io.emit('state:sync', publicState());
  });

  socket.on('admin:addPin', ({ pin }, cb) => {
    const p = String(pin || '').trim();
    if (!p) return cb && cb({ ok: false });
    if (!state.adminPins.includes(p)) {
      state.adminPins.push(p);
      persistState();
    }
    cb && cb({ ok: true });
  });

  // Seat controls (Lock / Unlock / Mute / Unmute / Remove)
  socket.on('admin:seatCtrl', ({ seatId, type }) => {
    const s = state.seats.find(x => x.id === seatId);
    if (!s) return;
    if (type === 'lock') s.locked = !s.locked;
    if (type === 'mute') {
      s.muted = !s.muted;
      s.forceMuted = s.muted;
      io.emit('webrtc:muteState', { seatId: s.id, muted: s.muted, forceMuted: s.forceMuted });
    }
    if (type === 'remove') {
      s.occupant = null;
      s.occupantSocketId = null;
      s.forceMuted = false;
      s.muted = false;
    }
    persistState();
    io.emit('state:sync', publicState());
  });

  // Admin seats a member from name list
  socket.on('admin:seatIn', ({ name }, cb) => {
    let seat = state.seats.find(s => !s.occupant && !s.locked);
    if (!seat) seat = state.seats.find(s => !s.occupant);
    if (!seat) return cb && cb({ ok: false, error: 'ባዶ ወንበር የለም' });
    seat.occupant = name;
    persistState();
    io.emit('state:sync', publicState());
    cb && cb({ ok: true, seatId: seat.id });
  });

  // Member clicks a seat to sit/stand
  socket.on('member:takeSeat', ({ seatId, userName }, cb) => {
    const actor = userName || (socket.data.user && socket.data.user.name);
    if (!actor) return cb && cb({ ok: false, error: 'መጀመሪያ ይግቡ።' });
    const target = state.seats.find(s => s.id === seatId);
    if (!target) return cb && cb({ ok: false, error: 'ወንበር አልተገኘም።' });
    if (target.locked) return cb && cb({ ok: false, error: 'ይህ ወንበር ተቆልፏል (Locked)።' });
    if (target.occupant && target.occupant !== actor) {
      return cb && cb({ ok: false, error: 'ይህ ወንበር ተይዟል (Occupied)።' });
    }

    state.seats.forEach(s => {
      if (s.occupant === actor) {
        s.occupant = null;
        s.occupantSocketId = null;
      }
    });

    if (target.occupant === actor) {
      target.occupant = null;
      target.occupantSocketId = null;
      persistState();
      io.emit('state:sync', publicState());
      return cb && cb({ ok: true, message: 'ከወንበር ወጥተዋል።', seated: false });
    }

    target.occupant = actor;
    target.occupantSocketId = socket.id;
    persistState();
    io.emit('state:sync', publicState());
    return cb && cb({ ok: true, message: `ወንበር ${target.id} ላይ ገብተዋል።`, seated: true, seatId: target.id });
  });

  // Single latest message (`note`) per user — replaces previous note and moves user to top
  socket.on('user:note', ({ email, name, text }, cb) => {
    const cleanText = String(text || '').trim();
    if (!cleanText) return cb && cb({ ok: false });

    const targetEmail = email || (socket.data.user && socket.data.user.email) || 'admin@kora.local';
    let u = state.users.find(x => x.email === targetEmail);
    if (!u) {
      u = {
        name: name || 'Admin',
        email: targetEmail,
        pass: '',
        status: 'approved',
        note: '',
        lastMsgAt: 0
      };
      state.users.unshift(u);
    }
    u.note = cleanText;
    u.lastMsgAt = Date.now();
    persistState();
    io.emit('state:sync', publicState());
    cb && cb({ ok: true });
  });


  // Member toggles own mic (blocked if admin force-muted)
  socket.on('member:toggleSelfMute', ({ seatId, userName }, cb) => {
    const actor = userName || (socket.data.user && socket.data.user.name);
    const s = state.seats.find(x => x.id === seatId && x.occupant === actor);
    if (!s) return cb && cb({ ok: false, error: 'በወንበር ላይ አይደሉም።' });
    if (s.forceMuted) {
      return cb && cb({ ok: false, forceMuted: true, error: 'አድሚኑ ማይክሮፎንዎን ዘግቶታል (Admin Force Mute)።' });
    }
    s.muted = !s.muted;
    persistState();
    io.emit('state:sync', publicState());
    io.emit('webrtc:muteState', { seatId: s.id, muted: s.muted, forceMuted: false });
    cb && cb({ ok: true, muted: s.muted });
  });

  // WebRTC Audio Signaling events
  socket.on('webrtc:joinAudio', ({ seatId, userName }) => {
    socket.join('kora-audio-room');
    socket.to('kora-audio-room').emit('webrtc:peerJoined', {
      peerId: socket.id,
      seatId,
      userName
    });
  });

  socket.on('webrtc:offer', ({ to, offer, seatId, userName }) => {
    io.to(to).emit('webrtc:offer', {
      from: socket.id,
      offer,
      seatId,
      userName
    });
  });

  socket.on('webrtc:answer', ({ to, answer }) => {
    io.to(to).emit('webrtc:answer', {
      from: socket.id,
      answer
    });
  });

  socket.on('webrtc:iceCandidate', ({ to, candidate }) => {
    io.to(to).emit('webrtc:iceCandidate', {
      from: socket.id,
      candidate
    });
  });

  socket.on('disconnect', () => {
    let changed = false;
    state.seats.forEach(s => {
      if (s.occupantSocketId === socket.id) {
        s.occupant = null;
        s.occupantSocketId = null;
        changed = true;
      }
    });
    socket.to('kora-audio-room').emit('webrtc:peerLeft', { peerId: socket.id });
    if (changed) {
      persistState();
      io.emit('state:sync', publicState());
    }
  });
});

const PORT = process.env.PORT || 4000;
loadInitialState().finally(() => {
  server.listen(PORT, () => {
    console.log(`KORA Meeting Backend running on port ${PORT}`);
  });
});
