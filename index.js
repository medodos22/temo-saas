const express = require('express');
const { Client, LocalAuth } = require('whatsapp-web.js');
const Groq = require('groq-sdk');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const JWT_SECRET = 'temo_saas_ultra_secure_secret_2026_production';
const groq = new Groq({ apiKey: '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' });

const uploadDir = './uploads';
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

let globalStats = { totalSaaSRevenue: 52000, totalStores: 2, totalActiveMessages: 145 };

let tenants = {
    "1": { id: "1", name: "TEMO Factory Store", plan: "Enterprise", subStatus: "Active", msgCount: 140, maxMsgs: 10000, nextOrderId: 10000, walletBalance: 450, phone: "201012345678", adminNotes: "VVIP Store" },
    "2": { id: "2", name: "Classic Wear Shop", plan: "Starter", subStatus: "Active", msgCount: 5, maxMsgs: 500, nextOrderId: 20000, walletBalance: 20, phone: "201198765432", adminNotes: "New Client" }
};

let users = [
    { id: "u1", email: "admin@temo.eg", passwordHash: bcrypt.hashSync("123456", 10), tenantId: "1", role: "Owner" },
    { id: "u2", email: "classic@wear.com", passwordHash: bcrypt.hashSync("123456", 10), tenantId: "2", role: "Owner" },
    { id: "super", email: "super@temo.saas", passwordHash: bcrypt.hashSync("super123", 10), tenantId: "0", role: "SuperAdmin" }
];

let tenantProducts = {
    "1": [{ id: 101, name: 'تيشرت صيفي كلاسيك', price: 150, desc: 'قطن 100% فاخر' }],
    "2": [{ id: 201, name: 'فستان سواريه راقي', price: 950, desc: 'تصميم تركي' }]
};

let tenantOrders = { "1": [], "2": [] };
let tenantLogs = { "1": [], "2": [] };
let otps = {};

let multiTenantClients = {};
let tenantQrs = {};
let tenantBotStatus = {};

function logTenantAction(tenantId, text) {
    console.log(`[Tenant ${tenantId}] ${text}`);
    if (tenantId === "0") return;
    if (!tenantLogs[tenantId]) tenantLogs[tenantId] = [];
    tenantLogs[tenantId].push('[' + new Date().toLocaleTimeString() + '] ' + text);
    if (tenantLogs[tenantId].length > 25) tenantLogs[tenantId].shift();
}

function initTenantWhatsApp(tenantId) {
    if (multiTenantClients[tenantId] || tenantId === "0") return;

    logTenantAction(tenantId, '⚙️ جاري تشغيل المحرك والاتصال بالخادم...');
    
    let client = new Client({
        authStrategy: new LocalAuth({ clientId: `tenant_${tenantId}` }),
        puppeteer: { headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] }
    });

    client.on('qr', (qr) => {
        tenantBotStatus[tenantId] = 'Disconnected';
        tenantQrs[tenantId] = qr;
        logTenantAction(tenantId, '⚠️ كود الـ QR جاهز ومحدث، يرجى المسح.');
    });

    client.on('ready', () => {
        tenantBotStatus[tenantId] = 'Connected';
        tenantQrs[tenantId] = '';
        logTenantAction(tenantId, '✅ تم ربط الحساب بنجاح!');
    });

    client.on('message', async msg => {
        let tenant = tenants[tenantId];
        if (!tenant || tenant.subStatus !== 'Active') return;
        if (msg.fromMe || msg.from.endsWith('@g.us')) return;

        tenant.msgCount++;
        globalStats.totalActiveMessages++;
        const chat = await msg.getChat();
        
        try {
            await chat.sendStateTyping();
            const completion = await groq.chat.completions.create({
                messages: [{ role: 'system', content: `أنت المساعد الذكي لمتجر ${tenant.name}. تعامل بالعامية المصرية وبأسلوب ودود.` }, { role: 'user', content: msg.body }],
                model: 'openai/gpt-oss-safeguard-20b'
            });
            await msg.reply(completion.choices[0].message.content);
        } catch(e) { logTenantAction(tenantId, 'AI Error: ' + e.message); }
    });

    client.initialize().catch(e => console.error(e));
    multiTenantClients[tenantId] = client;
}

Object.keys(tenants).forEach(id => initTenantWhatsApp(id));

const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.sendStatus(401);
    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

app.post('/api/auth/send-otp', (req, res) => {
    const { email } = req.body;
    let code = Math.floor(100000 + Math.random() * 900000).toString();
    otps[email] = { code, expires: Date.now() + 300000 };
    console.log(`[SMTP Simulation] ✉️ الرمز المرسل إلى ${email} هو: ${code}`);
    res.json({ success: true, message: 'تم إرسال الرمز' });
});

app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body;
    const user = users.find(u => u.email === email);
    if (!user || !bcrypt.compareSync(password, user.passwordHash)) return res.status(400).json({ error: 'بيانات خاطئة' });
    const token = jwt.sign({ id: user.id, tenantId: user.tenantId, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
    res.json({ token, tenantId: user.tenantId, role: user.role });
});

app.get('/api/saas/dashboard-data', authenticateToken, (req, res) => {
    let tId = req.user.tenantId;
    if (req.user.role === 'SuperAdmin') return res.json({ isSuper: true, globalStats, tenants: Object.values(tenants) });
    let totalEarnings = tenantOrders[tId]?.filter(o => o.status === 'Delivered').reduce((sum, o) => sum + o.price, 0) || 0;
    res.json({
        isSuper: false, tenantInfo: tenants[tId], botStatus: tenantBotStatus[tId] || 'Disconnected', qrCodeData: tenantQrs[tId] || '',
        products: tenantProducts[tId] || [], orders: tenantOrders[tId] || [], logs: tenantLogs[tId] || [], stats: { totalEarnings, orderCount: tenantOrders[tId]?.length || 0 }
    });
});

app.get('/', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html lang="ar" dir="rtl">
        <head>
            <meta charset="UTF-8">
            <title>TEMO SaaS Dashboard</title>
            <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
            <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
            <style>
                :root { --bg: #f8fafc; --panel: #ffffff; --text: #0f172a; --primary: #4f46e5; --border: #e2e8f0; --success: #10b981; }
                body.dark-mode { --bg: #0b0f19; --panel: #111827; --text: #f8fafc; --border: #1f2937; }
                body { margin: 0; font-family: sans-serif; background: var(--bg); color: var(--text); }
                .navbar { background: var(--panel); padding: 15px 40px; display: flex; justify-content: space-between; border-bottom: 1px solid var(--border); }
                .card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 20px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); }
                .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 20px; }
                input { width: 100%; padding: 12px; margin: 8px 0; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--text); box-sizing: border-box; }
                .btn { background: var(--primary); color: white; padding: 12px 24px; border: none; border-radius: 8px; cursor: pointer; font-weight: bold; transition: all 0.2s; }
                .btn:hover { opacity: 0.9; }
                .console { background: #090d16; color: #38bdf8; padding: 15px; font-family: monospace; height: 150px; overflow-y: auto; border-radius: 8px; text-align: left; direction: ltr; }
                table { width: 100%; border-collapse: collapse; margin-top: 15px; }
                th, td { padding: 14px; border-bottom: 1px solid var(--border); text-align: center; }
                th { background: var(--primary); color: white; }
                .badge { padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: bold; background: #e2e8f0; color: #475569; }
            </style>
        </head>
        <body>
            <div class="navbar">
                <div style="font-weight: 800; font-size: 22px; color: var(--primary);"><i class="fa-solid fa-layer-group"></i> TEMO SaaS Pro</div>
                <div>
                    <button class="btn" style="background:none; color:var(--text); font-size:18px;" onclick="document.body.classList.toggle('dark-mode')"><i class="fa-solid fa-moon"></i></button>
                    <button id="logout" class="btn" style="background:#ef4444; display:none;" onclick="location.reload()">خروج</button>
                </div>
            </div>
            <div class="container" style="max-width:1100px; margin:30px auto; width:90%;">
                
                <div id="auth-panel" class="card" style="max-width:400px; margin:40px auto; text-align:center;">
                    <h3 style="margin-bottom:20px;">تسجيل الدخول للمنصة</h3>
                    <input type="email" id="email" value="admin@temo.eg">
                    <input type="password" id="password" value="123456">
                    <button class="btn" style="width:100%; margin-top:10px;" onclick="login()">دخول آمن</button>
                </div>

                <div id="dashboard" style="display:none;">
                    <h2 id="title" style="margin-bottom:25px;">لوحة التحكم</h2>
                    <div class="grid">
                        <div class="card">
                            <h4><i class="fa-brands fa-whatsapp"></i> اتصال الواتساب</h4>
                            <p id="bot" style="font-size:22px; font-weight:bold; color:#ef4444; margin:10px 0;">فحص الحالة...</p>
                        </div>
                        <div class="card">
                            <h4><i class="fa-solid fa-box"></i> الباقة والرسائل</h4>
                            <p id="plan" style="font-size:22px; font-weight:bold; margin:10px 0;">...</p>
                            <small id="quota" style="color:gray;"></small>
                        </div>
                        <div class="card">
                            <h4><i class="fa-solid fa-wallet"></i> الأرباح والمالية</h4>
                            <p id="rev" style="font-size:22px; font-weight:bold; color:#10b981; margin:10px 0;">0 LE</p>
                        </div>
                    </div>
                    
                    <div id="qr-box" class="card" style="display:none; text-align:center; border: 2px dashed orange;">
                        <h3 style="color:orange;"><i class="fa-solid fa-qrcode"></i> يرجى عمل سكان بالواتساب الآن:</h3>
                        <div id="qrcode" style="display:inline-block; padding:15px; background:white; border-radius:8px; box-shadow:0 4px 10px rgba(0,0,0,0.1);"></div>
                    </div>

                    <div class="card" style="background:#090f1c; color:#38bdf8;">
                        <h4><i class="fa-solid fa-terminal"></i> مراقب السيرفر والمساعد الذكي المباشر</h4>
                        <div class="console" id="logs"></div>
                    </div>

                    <div class="card" style="padding:0; overflow:hidden;">
                        <table>
                            <thead>
                                <tr>
                                    <th>رقم الأوردر</th>
                                    <th>الهاتف</th>
                                    <th>العنوان</th>
                                    <th>الحالة</th>
                                </tr>
                            </thead>
                            <tbody id="rows"></tbody>
                        </table>
                    </div>
                </div>
            </div>
            <script>
                let token='', cachedQr='';
                function login(){
                    fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:document.getElementById('email').value,password:document.getElementById('password').value})}).then(res=>res.json()).then(d=>{
                        if(d.error) return alert(d.error);
                        token = d.token; document.getElementById('auth-panel').style.display='none'; document.getElementById('logout').style.display='block'; document.getElementById('dashboard').style.display='block';
                        setInterval(sync, 2000);
                    });
                }
                function sync(){
                    fetch('/api/saas/dashboard-data',{headers:{'Authorization':'Bearer '+token}}).then(res=>res.json()).then(data=>{
                        document.getElementById('title').innerText = 'متجر: ' + data.tenantInfo.name;
                        document.getElementById('plan').innerText = data.tenantInfo.plan;
                        document.getElementById('quota').innerText = `الرسائل المستهلكة: ${data.tenantInfo.msgCount} / ${data.tenantInfo.maxMsgs}`;
                        document.getElementById('bot').innerText = data.botStatus==='Connected'?'متصل الآن':'غير متصل';
                        document.getElementById('bot').style.color = data.botStatus==='Connected'?'#10b981':'#ef4444';
                        document.getElementById('rev').innerText = data.tenantInfo.walletBalance + ' LE';
                        
                        if(data.qrCodeData && data.botStatus!=='Connected'){
                            document.getElementById('qr-box').style.display='block';
                            if(cachedQr!==data.qrCodeData){ cachedQr=data.qrCodeData; document.getElementById('qrcode').innerHTML=''; new QRCode(document.getElementById('qrcode'),{text:data.qrCodeData,width:180,height:180}); }
                        } else { document.getElementById('qr-box').style.display='none'; cachedQr=''; }
                        
                        document.getElementById('logs').innerHTML = data.logs.map(l=>'<div>'+l+'</div>').reverse().join('') || '<div>[System] في انتظار العمليات...</div>';
                        document.getElementById('rows').innerHTML = data.orders.map(o=>'<tr><td>#'+o.orderId+'</td><td>'+o.phone+'</td><td>'+o.address+'</td><td><span class="badge">'+o.status+'</span></td></tr>').join('') || '<tr><td colspan="4">في انتظار أوردرات جديدة من العملاء...</td></tr>';
                    });
                }
            </script>
        </body>
        </html>
    `);
});

app.listen(3000, () => console.log('🚀 TEMO SaaS System fully configured and running on http://localhost:3000'));