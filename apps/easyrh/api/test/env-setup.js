process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST || 'postgresql://easy:easy@localhost:5432/easyrh_test';
process.env.JWT_ACCESS_SECRET = 'test-secret-test-secret-test-secret-0123456789';
process.env.RATE_LIMIT_PER_MINUTE = '100000';
process.env.COMPANY_ID = 'zina-fresh';
process.env.MATRICULE_PREFIX = 'ZF';
delete process.env.HUB_URL;
delete process.env.HUB_API_KEY;
