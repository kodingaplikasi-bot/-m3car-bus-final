export interface AppEnv {
  MIDTRANS_SERVER_KEY?: string;
  MIDTRANS_CLIENT_KEY?: string;
  MIDTRANS_IS_PRODUCTION?: string;
  PAYMENT_WEBHOOK_SECRET?: string;
  APP_URL?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_DATABASE_ID?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_DATABASE_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  NODE_ENV?: string;
}

export function readProcessEnv(): AppEnv {
  if (typeof process === 'undefined' || !process.env) return {};
  return {
    MIDTRANS_SERVER_KEY: process.env.MIDTRANS_SERVER_KEY,
    MIDTRANS_CLIENT_KEY: process.env.MIDTRANS_CLIENT_KEY,
    MIDTRANS_IS_PRODUCTION: process.env.MIDTRANS_IS_PRODUCTION,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    APP_URL: process.env.APP_URL,
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    FIREBASE_DATABASE_ID: process.env.FIREBASE_DATABASE_ID,
    VITE_FIREBASE_PROJECT_ID: process.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_DATABASE_ID: process.env.VITE_FIREBASE_DATABASE_ID,
    FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY,
    NODE_ENV: process.env.NODE_ENV,
  };
}

export function getFirebaseProjectId(env: AppEnv): string {
  return (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || '').trim();
}

export function getFirebaseDatabaseId(env: AppEnv): string {
  return (env.FIREBASE_DATABASE_ID || env.VITE_FIREBASE_DATABASE_ID || '(default)').trim();
}

export function getMidtransServerKey(env: AppEnv): string {
  return (env.MIDTRANS_SERVER_KEY || '').trim();
}

export function getMidtransClientKey(env: AppEnv): string {
  return (env.MIDTRANS_CLIENT_KEY || '').trim();
}

export function isMidtransProduction(env: AppEnv): boolean {
  return (env.MIDTRANS_IS_PRODUCTION || '').trim().toLowerCase() === 'true';
}

export function getPaymentWebhookSecret(env: AppEnv): string {
  return (env.PAYMENT_WEBHOOK_SECRET || '').trim();
}

export function getMidtransApiBaseUrl(env: AppEnv): string {
  return isMidtransProduction(env) ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
}

export function getMidtransSnapBaseUrl(env: AppEnv): string {
  return isMidtransProduction(env) ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
}
