// Runs before each test file's imports. Points the app at the TEST database and
// forces deterministic providers. Must set env BEFORE config/env.ts is imported.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.DIRECT_URL = process.env.TEST_DATABASE_URL;
process.env.AI_PROVIDER = "mock";
process.env.EMBEDDING_PROVIDER = "mock";
process.env.EMAIL_PROVIDER = "console";
process.env.WORKER_ENABLED = "false";
process.env.ENABLE_DEV_ROUTES = "false";
process.env.STORAGE_PROVIDER = "local";
process.env.UPLOAD_DIR = "./storage-test";
// Cloud API "configured" for delivery tests. The WhatsApp channel still only
// activates when a test sets whatsappProvider=cloud + adds WHATSAPP to the
// delivery channels + the student has a phone and consent; sends go through the
// injected test sender (setCloudSender), never the real Graph API.
process.env.WHATSAPP_ENABLED = "true";
process.env.WHATSAPP_CLOUD_TOKEN = "test-token";
process.env.WHATSAPP_PHONE_NUMBER_ID = "test-phone-id";
process.env.WHATSAPP_CLOUD_BUSINESS_ACCOUNT_ID = "test-waba";
process.env.WHATSAPP_APP_SECRET = "test-secret";
process.env.WHATSAPP_CLOUD_TEST_RECIPIENT = "+15551230000";
process.env.STUDENT_RATE_PER_HOUR = "100";
