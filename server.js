// backend/server.js
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const http = require('http'); 
const { Server } = require('socket.io'); 
const path = require('path');
const fs = require('fs'); 
const multer = require('multer'); // Added Multer
require('dotenv').config();

// ==========================================
// 1. REGISTER ALL MODELS FIRST (CRITICAL FIX)
// ==========================================
require('./models/Client'); 
const Message = require('./models/Message'); 
const Guard = require('./models/Guard'); 
const Attendance = require('./models/Attendance');
const Overtime = require('./models/Overtime');
const Equipment = require('./models/Equipment');
const EquipmentInvoice = require('./models/EquipmentInvoice');
const inventoryRoutes = require('./routes/inventoryRoutes'); 
const masterItemRoutes = require('./routes/masterItemRoutes'); 

// ==========================================
// 2. IMPORT ROUTES AFTER MODELS
// ==========================================
const chatRoutes = require('./routes/chatRoutes'); 
const clientRoutes = require('./routes/clientRoutes'); 
const equipmentRoutes = require('./routes/equipmentRoutes');
const guardRoutes = require('./routes/guardRoutes');
const attendanceRoutes = require('./routes/attendanceRoutes');
const financeRoutes = require('./routes/financeRoutes');
const teamRoutes = require('./routes/teamRoutes');
const billingRoutes = require('./routes/billingRoutes'); 
const reportRoutes = require('./routes/reportRoutes');
const clientBillingRoutes = require('./routes/clientBillingRoutes');
const leadRoutes = require('./routes/leadRoutes');
const settingsRoutes = require('./routes/settingsRoutes');

const app = express();
app.use(express.json());
app.use(cors());

// --- NEW: MULTER & STATIC UPLOADS CONFIG ---
// Make sure 'uploads' folder exists
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

// Serve uploads folder statically
app.use('/uploads', express.static(uploadDir));

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, 'uploads/'); 
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + '-' + file.originalname);
    }
});
const upload = multer({ storage });

// Create HTTP Server for Socket.io
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "http://localhost:3000", 
    methods: ["GET", "POST"]
  }
});

// MongoDB Connection
mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log("✅ KRISHA DB Connected"))
  .catch(err => console.error("❌ DB Connection Error:", err));

// --- REAL-TIME LOGIC ---
let liveLocations = {}; 
let onlineUsers = {};

io.on('connection', (socket) => {
    console.log('📡 Socket Connected:', socket.id);

    socket.on('user_online', (userData) => {
        onlineUsers[socket.id] = userData;
        io.emit('online_users', Object.values(onlineUsers));
    });

    socket.on('update_location', async (data) => {
        try {
            const updatedGuard = await Guard.findOneAndUpdate(
                { phone: data.phone }, 
                { 
                    "location.lat": data.lat, 
                    "location.lng": data.lng, 
                    "location.lastUpdated": new Date(),
                    status: 'Active' 
                },
                { new: true } 
            );

            if (updatedGuard) {
                liveLocations[data.phone] = { 
                    name: updatedGuard.name,
                    phone: updatedGuard.phone,
                    lat: data.lat, 
                    lng: data.lng, 
                    timestamp: new Date() 
                };
                io.emit('location_feed', Object.values(liveLocations));
            }
        } catch (err) {
            console.error("🚨 Location Sync Error:", err);
        }
    });

    socket.on('send_message', async (data) => {
        try {
            const newMessage = new Message({
                sender: data.sender,
                role: data.role || 'User',
                text: data.text || "",
                messageType: data.messageType || 'text', // IMPORTANT: Save the type (image/doc)
                fileUrl: data.fileUrl || null,           // IMPORTANT: Save the actual link
                timestamp: new Date()
            });
            await newMessage.save();
            io.emit('receive_message', newMessage);
        } catch (err) {
            console.error("🚨 Chat Save Error:", err);
        }
    });

    socket.on('disconnect', () => {
        delete onlineUsers[socket.id];
        io.emit('online_users', Object.values(onlineUsers));
    });
});

// ==========================================
// 3. API ROUTES
// ==========================================

// NEW: Upload Endpoint
app.post('/api/chat/upload', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).send('No file uploaded.');
    const fileUrl = `http://localhost:5000/uploads/${req.file.filename}`;
    res.json({ fileUrl });
});

app.get('/api/attendance/daily-stats', async (req, res) => {
  try {
    const { date } = req.query; 
    if (!date) return res.status(400).json({ error: "Date is required" });

    const totalGuards = await Guard.countDocuments();
    const totalTeam = await require('./models/Team').countDocuments();
    const presentCount = await Attendance.countDocuments({ date, status: 'Present' });
    const absentCount = await Attendance.countDocuments({ date, status: 'Absent' });

    res.json({
      total: totalGuards + totalTeam,
      present: presentCount,
      absent: absentCount,
      date: date
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/equipment-list', async (req, res) => {
    try {
        const data = await Equipment.find().populate('client');
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: "Failed to fetch equipment" });
    }
});

app.post('/api/equipment-add', async (req, res) => {
    try {
        const newItem = new Equipment(req.body);
        await newItem.save();
        res.json({ message: "Equipment added successfully!" });
    } catch (err) {
        res.status(500).json({ error: "Failed to add equipment", details: err.message });
    }
});

// NEW: Equipment Invoices Endpoint
app.get('/api/equipment-invoices', async (req, res) => {
    try {
        const invoices = await EquipmentInvoice.find().sort({ billingDate: -1 });
        res.json(invoices);
    } catch (err) {
        res.status(500).json({ error: "Failed to fetch equipment invoices", details: err.message });
    }
});

app.use('/api/chat', chatRoutes); 
app.use('/api/clients', clientRoutes); 
app.use('/api/equipment', equipmentRoutes);
app.use('/api/guards', guardRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/team', teamRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/master-items', masterItemRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/client-billing', clientBillingRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/settings', settingsRoutes);

app.get('/', (req, res) => {
    res.send("Krisha Fire Backend Server is Live!");
});

app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).send('Something broke!');
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`🚀 Krisha Backend Running on Port ${PORT}`));