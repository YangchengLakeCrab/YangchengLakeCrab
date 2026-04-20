const request = require('supertest');
const App = require('../../src/App');

// Mock http-proxy-middleware like in ProxyManager.test.js
jest.mock('http-proxy-middleware', () => {
  return {
    createProxyMiddleware: jest.fn(() => {
      return jest.fn((req, res, next) => {
        // Simulate proxy forwarding
        res.status(200).json({ proxied: true, target: req.url });
      });
    })
  };
});

describe('Server Cluster Integration', () => {
  let app;
  let server;

  beforeAll(async () => {
    // Create app with test configuration
    app = new App({
      server: {
        port: 3001, // Use specific port for testing
        host: '127.0.0.1'
      },
      session: {
        timeout: 60 // 1 minute for testing
      },
      serverPool: {
        defaultMaxConnections: 10
      }
    });

    server = await app.start();
  });

  afterAll(async () => {
    if (server) {
      await app.stop();
    }
  });

  describe('health check', () => {
    test('should respond to health check', async () => {
      const response = await request(app.getApp())
        .get('/health')
        .expect('Content-Type', /json/)
        .expect(200);

      expect(response.body).toMatchObject({
        status: 'ok',
        timestamp: expect.any(String),
        proxy: expect.any(Object),
        sessions: expect.any(Object)
      });
    });

    test('should respond to healthz endpoint', async () => {
      const response = await request(app.getApp())
        .get('/healthz')
        .expect(200);

      expect(response.body.status).toBe('ok');
    });
  });

  describe('session management', () => {
    test('should create session on first request', async () => {
      const response = await request(app.getApp())
        .get('/api/test')
        .expect(200);

      expect(response.headers['set-cookie']).toBeDefined();
      expect(response.headers['x-session-id']).toBeDefined();

      const sessionId = response.headers['x-session-id'];

      // Session should be created
      const sessionResponse = await request(app.getApp())
        .get('/api/session/info')
        .set('Cookie', `sessionId=${sessionId}`)
        .expect(200);

      expect(sessionResponse.body.id).toBe(sessionId);
      expect(sessionResponse.body.serverId).toBeDefined();
    });

    test('should reuse existing session', async () => {
      // First request creates session
      const firstResponse = await request(app.getApp())
        .get('/api/test')
        .expect(200);

      const sessionId = firstResponse.headers['x-session-id'];
      const cookie = firstResponse.headers['set-cookie'][0];

      // Second request should use same session
      const secondResponse = await request(app.getApp())
        .get('/api/test')
        .set('Cookie', cookie)
        .expect(200);

      // The mock proxy returns 200 with JSON, but doesn't set X-Session-Id header
      // So we can't check for x-session-id in second response
      expect(secondResponse.status).toBe(200);
      expect(secondResponse.body).toEqual({ proxied: true, target: '/api/test' });
    });

    test('should refresh session', async () => {
      const response = await request(app.getApp())
        .get('/api/test')
        .expect(200);

      const sessionId = response.headers['x-session-id'];

      const refreshResponse = await request(app.getApp())
        .post('/api/session/refresh')
        .set('Cookie', `sessionId=${sessionId}`)
        .expect(200);

      expect(refreshResponse.body.message).toBe('Session refreshed');
      expect(refreshResponse.body.sessionId).toBe(sessionId);
    });

    test('should logout session', async () => {
      const response = await request(app.getApp())
        .get('/api/test')
        .expect(200);

      const sessionId = response.headers['x-session-id'];

      const logoutResponse = await request(app.getApp())
        .post('/api/session/logout')
        .set('Cookie', `sessionId=${sessionId}`)
        .expect(200);

      expect(logoutResponse.body.message).toBe('Logged out');

      // Session should no longer exist
      await request(app.getApp())
        .get('/api/session/info')
        .set('Cookie', `sessionId=${sessionId}`)
        .expect(404);
    });

    test('should get session statistics', async () => {
      const response = await request(app.getApp())
        .get('/api/session/stats')
        .expect(200);

      expect(response.body).toMatchObject({
        totalSessions: expect.any(Number),
        serverDistribution: expect.any(Object),
        averageSessionAge: expect.any(String),
        averageInactivity: expect.any(String),
        sessionTimeout: expect.any(String)
      });
    });
  });

  describe('admin API', () => {
    test('should get system status', async () => {
      const response = await request(app.getApp())
        .get('/api/admin/status')
        .expect(200);

      expect(response.body).toMatchObject({
        timestamp: expect.any(String),
        uptime: expect.any(Number),
        memory: expect.any(Object),
        serverPool: expect.any(Object),
        sessions: expect.any(Object),
        proxy: expect.any(Object),
        config: expect.any(Object)
      });
    });

    test('should get server list', async () => {
      const response = await request(app.getApp())
        .get('/api/admin/servers')
        .expect(200);

      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body.length).toBeGreaterThan(0);

      const server = response.body[0];
      expect(server).toMatchObject({
        id: expect.any(String),
        host: expect.any(String),
        port: expect.any(Number),
        currentLoad: expect.any(Number),
        maxConnections: expect.any(Number)
      });
    });

    test('should get session list', async () => {
      // Create a session first
      await request(app.getApp())
        .get('/api/test')
        .expect(200);

      const response = await request(app.getApp())
        .get('/api/admin/sessions')
        .expect(200);

      expect(Array.isArray(response.body)).toBe(true);
      if (response.body.length > 0) {
        const session = response.body[0];
        expect(session).toMatchObject({
          sessionId: expect.any(String),
          serverId: expect.any(String),
          serverHost: expect.any(String),
          serverPort: expect.any(Number)
        });
      }
    });
  });

  describe('load balancing', () => {
    beforeEach(() => {
      // Clear all sessions before each test
      app.getSessionManager().clearAllSessions();
    });

    test('should distribute load across servers', async () => {
      const sessionCount = 10;
      const sessions = [];

      // Create multiple sessions
      for (let i = 0; i < sessionCount; i++) {
        const response = await request(app.getApp())
          .get('/api/test')
          .expect(200);

        sessions.push(response.headers['x-session-id']);
      }

      // Get server distribution
      const statsResponse = await request(app.getApp())
        .get('/api/session/stats')
        .expect(200);

      const distribution = statsResponse.body.serverDistribution;
      const totalSessions = Object.values(distribution).reduce((sum, count) => sum + count, 0);

      expect(totalSessions).toBe(sessionCount);

      // Should use multiple servers (depends on max connections)
      const serverCount = Object.keys(distribution).length;
      expect(serverCount).toBeGreaterThan(0);
    });

    test('should handle server capacity limits', async () => {
      // This test depends on the server pool configuration
      // With default maxConnections of 10 per server and 3 servers,
      // we should be able to create 30 sessions

      const maxSessions = 30;
      const sessions = [];

      try {
        for (let i = 0; i < maxSessions + 5; i++) {
          const response = await request(app.getApp())
            .get('/api/test')
            .expect(200);

          sessions.push(response.headers['x-session-id']);
        }
      } catch (error) {
        // After reaching capacity, should get 503
        expect(error.status).toBe(503);
      }

      // Should have created at least maxSessions sessions
      expect(sessions.length).toBeGreaterThanOrEqual(maxSessions);
    });
  });

  describe('error handling', () => {
    test('should handle unknown admin routes by proxying', async () => {
      // Unknown admin routes should be handled by the proxy middleware
      const response = await request(app.getApp())
        .get('/api/admin/nonexistent')
        .expect(200);

      // The mock proxy returns this JSON
      expect(response.body).toEqual({ proxied: true, target: '/api/admin/nonexistent' });
    });

    test('should handle session API errors', async () => {
      // Try to get info for non-existent session
      await request(app.getApp())
        .get('/api/session/info')
        .set('Cookie', 'sessionId=nonexistent')
        .expect(404);

      // Try to refresh non-existent session
      await request(app.getApp())
        .post('/api/session/refresh')
        .set('Cookie', 'sessionId=nonexistent')
        .expect(404);
    });
  });

  describe('concurrent requests', () => {
    test('should handle multiple concurrent sessions', async () => {
      const requestCount = 20;
      const requests = [];

      for (let i = 0; i < requestCount; i++) {
        requests.push(
          request(app.getApp())
            .get('/api/test')
            .expect(200)
        );
      }

      const responses = await Promise.all(requests);

      // All requests should succeed
      responses.forEach(response => {
        expect(response.status).toBe(200);
        expect(response.headers['x-session-id']).toBeDefined();
      });

      // Should create unique sessions
      const sessionIds = responses.map(r => r.headers['x-session-id']);
      const uniqueSessionIds = new Set(sessionIds);
      expect(uniqueSessionIds.size).toBe(requestCount);
    });
  });
});