require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');

const { generarDoradosIniciales } = require('./services/dorados');
const { cargarConfigInicial } = require('./services/configStore');

const app = express();
app.set('trust proxy', 1); // Render va detrás de un proxy: así el límite es por cliente

console.log("🔥 Iniciando servidor...");

// ========================
// VALIDAR VARIABLES
// ========================
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("❌ Faltan variables de Supabase");
  process.exit(1);
}

if (process.env.BOLD_TEST_MODE === 'true') {
  console.warn("⚠️ BOLD_TEST_MODE=true: el webhook acepta firmas con llave vacía. NUNCA usar en producción.");
}
for (const v of ['BOLD_IDENTITY_KEY', 'BOLD_SECRET_KEY', 'SITE_URL']) {
  if (!process.env[v]) console.warn(`⚠️ Falta la variable ${v}`);
}

// ========================
// MIDDLEWARES
// ========================
app.use(
  helmet({
    contentSecurityPolicy: false
  })
);

app.use(cors());
app.use(express.json({
  limit: '12mb',
  // La firma de Bold se calcula sobre el cuerpo original
  verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/webhook-bold')) req.rawBody = buf; }
}));
app.use(express.urlencoded({ extended: true }));

// 🔥 DESACTIVAR CACHE (CLAVE PARA RENDER)
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});

// ========================
// RUTAS API
// ========================
app.use('/api', require('./routes/servicio'));
app.use('/api', require('./routes/crear-transaccion'));
app.use('/api', require('./routes/estado'));
app.use('/api', require('./routes/webhook'));
app.use('/api', require('./routes/progreso'));
app.use('/api', require('./routes/admin'));
app.use('/api', require('./routes/exportar'));
app.use('/api', require('./routes/mis-codigos'));
app.use('/api', require('./routes/transferencias'));
app.use('/api', require('./routes/notif-admin'));
app.use('/api', require('./routes/config'));

// ========================
// TEST
// ========================
app.get('/api/test', (req, res) => {
  res.json({ ok: true });
});

// ========================
// FRONTEND
// ========================
const frontendPath = path.join(__dirname, '../frontend');

// Servir imágenes desde Web/imagenes/ (fuera del frontend)
app.use('/imagenes', express.static(path.join(__dirname, '../imagenes')));

app.use(express.static(frontendPath));

// Rutas /api/* no encontradas → devuelve JSON, no HTML
app.all('/api/*', (req, res) => {
  res.status(404).json({ error: `Ruta ${req.path} no encontrada` });
});

// Admin — debe ir ANTES del catch-all *
app.get('/Admin.html', (req, res) => {
  const filePath = path.join(frontendPath, 'Admin.html');
  console.log('🔍 Buscando Admin.html en:', filePath);
  res.sendFile(filePath, err => {
    if (err) console.error('❌ No encontrado:', err.message);
  });
});

// Ganador — ruta pública /ganador y /ganador.html
app.get(['/ganador', '/ganador.html'], (req, res) => {
  res.sendFile(path.join(frontendPath, 'ganador.html'), err => {
    if (err) console.error('❌ ganador.html no encontrado:', err.message);
  });
});

// Servicio técnico también en /mantenimiento
app.get('/mantenimiento', (req, res) => {
  res.sendFile(path.join(frontendPath, 'mantenimiento.html'));
});

// Todo lo demás → SPA index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'));
});
// ========================
// ERROR GLOBAL
// ========================
app.use((err, req, res, next) => {
  console.error('💥 ERROR:', err);
  res.status(500).json({ error: 'Error interno' });
});

// ========================
// INICIAR
// ========================
const PORT = process.env.PORT || 3000;

(async () => {
  // Cargar config persistida (precio, premio, nombre de la dinámica, etc.)
  // ANTES de aceptar tráfico, para que ninguna venta use valores por defecto.
  await cargarConfigInicial();

  app.listen(PORT, async () => {
    console.log(`🚀 Servidor en puerto ${PORT}`);
    await generarDoradosIniciales();
  });
})();