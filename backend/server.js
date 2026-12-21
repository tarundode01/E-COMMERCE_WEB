import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { connectDB } from './config/db.js';
import authRoutes from './routes/authRoutes.js';
import productRoutes from './routes/productRoutes.js';
import categoryRoutes from './routes/categoryRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import adminOrderRoutes from './routes/adminOrderRoutes.js';
import adminCustomerRoutes from './routes/adminCustomerRoutes.js';
import adminAnalyticsRoutes from './routes/adminAnalyticsRoutes.js';
import adminSettingsRoutes from './routes/adminSettingsRoutes.js';
import reviewRoutes from './routes/reviewRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import vendorRoutes from './routes/vendorRoutes.js';
import adminVendorRoutes from './routes/adminVendorRoutes.js';
import newsletterRoutes from './routes/newsletterRoutes.js';
import { getPublicStoreBySlug } from './controllers/vendorController.js';
import StoreSettings from './models/StoreSettings.js';

// Load environment variables
dotenv.config();

// Connect to MongoDB
connectDB();

const app = express();
const PORT = process.env.PORT || 5000;

// Ensure DB connection for serverless cold-starts
app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    console.error('Database connection error:', err);
    next();
  }
});

// Root Route for backend health and status
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'E-Commerce Backend API is live and running smoothly!',
    healthCheck: '/api/health',
    endpoints: ['/api/products', '/api/categories', '/api/auth'],
  });
});

// Security Headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
});

// Lightweight in-memory rate limiter for sensitive endpoints
const createRateLimiter = ({ windowMs = 15 * 60 * 1000, max = 100, message = 'Too many requests, please try again later.' }) => {
  const requests = new Map();
  // Periodic cleanup of stale tracking records
  setInterval(() => {
    const now = Date.now();
    for (const [key, record] of requests.entries()) {
      if (now - record.startTime > windowMs) {
        requests.delete(key);
      }
    }
  }, 5 * 60 * 1000).unref();

  return (req, res, next) => {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    // Bypass or grant high allowance for localhost in development
    const isLocalhost =
      ip === '127.0.0.1' ||
      ip === '::1' ||
      ip === '::ffff:127.0.0.1' ||
      ip.includes('127.0.0.1') ||
      ip === 'localhost';

    if (process.env.NODE_ENV !== 'production' && isLocalhost) {
      return next();
    }

    const now = Date.now();
    let record = requests.get(ip);
    if (!record || now - record.startTime > windowMs) {
      record = { count: 1, startTime: now };
      requests.set(ip, record);
      return next();
    }
    record.count++;
    if (record.count > max) {
      return res.status(429).json({
        success: false,
        message,
        retryAfterSeconds: Math.ceil((windowMs - (now - record.startTime)) / 1000),
      });
    }
    next();
  };
};

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many authentication attempts from this IP. Please try again after 15 minutes.',
});

const checkoutRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Order creation rate limit reached. Please wait a moment before trying again.',
});

// Middlewares
const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
  : [];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, curl, server-to-server) or when CORS_ORIGIN is not configured
      if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);
app.use(express.json());

// Serve secure backend uploads (isolated from frontend source directory)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.join(__dirname, 'uploads');

app.use('/api/uploads', express.static(uploadsDir));
app.use('/uploads', express.static(uploadsDir));
app.use('/api/uploads', express.static(path.resolve('uploads')));
app.use('/uploads', express.static(path.resolve('uploads')));
app.use('/api/uploads', express.static(path.resolve('backend/uploads')));
app.use('/uploads', express.static(path.resolve('backend/uploads')));

// Health Check Endpoint
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    message: 'Backend server is running smoothly',
    timestamp: new Date().toISOString(),
  });
});

// Authentication Routes (with rate limiting protection)
app.use('/api/auth', authRateLimiter, authRoutes);

// Product CRUD Routes
app.use('/api/products', productRoutes);

// Image Upload Routes (Admin only)
app.use('/api/upload', uploadRoutes);

// Reviews Direct Routes
app.use('/api/reviews', reviewRoutes);

// Category CRUD Routes
app.use('/api/categories', categoryRoutes);

// Order Customer & Shared Routes (with rate limiting protection)
app.use('/api/orders', checkoutRateLimiter, orderRoutes);

// Admin Dedicated Order Management Routes
app.use('/api/admin/orders', adminOrderRoutes);

// Admin Dedicated Customer Management Routes
app.use('/api/admin/customers', adminCustomerRoutes);

// Admin Dedicated Analytics & Telemetry Routes
app.use('/api/admin/analytics', adminAnalyticsRoutes);

// Vendor Store & Registration Routes (Phase 2 & 4 SaaS functionality)
app.use('/api/vendor', vendorRoutes);

// Public Storefront Atelier Profile Route
app.get('/api/stores/:slug', getPublicStoreBySlug);

// Newsletter Subscription Route
app.use('/api/newsletter', newsletterRoutes);

// Admin Dedicated Vendor Application Review Routes (Phase 3 SaaS functionality)
app.use('/api/admin/vendors', adminVendorRoutes);

// Public Store Settings (Read-only for storefront, footers, and concierge channels)
app.get('/api/settings', async (req, res) => {
  try {
    const settings = await StoreSettings.getSettings();
    return res.status(200).json({
      success: true,
      settings: {
        storeName: settings.storeName,
        logoUrl: settings.logoUrl,
        description: settings.description || settings.storeDescription,
        supportEmail: settings.supportEmail,
        supportPhone: settings.supportPhone || settings.phoneNumber,
        shippingFee: settings.shippingFee,
        freeShippingThreshold: settings.freeShippingThreshold,
        cancellationPolicy: settings.cancellationPolicy,
      },
    });
  } catch (error) {
    console.error('Error fetching public store settings:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve store settings',
    });
  }
});

// Admin Dedicated Store Settings Routes
app.use('/api/admin/settings', adminSettingsRoutes);

// 404 Not Found Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `API route not found: ${req.method} ${req.originalUrl}`,
  });
});

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Unhandled Server Error:', err);
  res.status(500).json({
    success: false,
    message: 'Internal server error occurred',
    error: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
}

export default app;
