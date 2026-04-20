const ProxyManager = require('../../src/proxy/ProxyManager');
const SessionManager = require('../../src/sessions/SessionManager');
const ServerPool = require('../../src/servers/ServerPool');

// Mock dependencies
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

describe('ProxyManager', () => {
  let proxyManager;
  let sessionManager;
  let serverPool;
  let mockCreateProxyMiddleware;

  beforeEach(() => {
    jest.clearAllMocks();

    // Setup server pool and session manager
    serverPool = new ServerPool();
    serverPool.addServer('server1', { host: 'localhost', port: 8081, maxConnections: 10 });
    serverPool.addServer('server2', { host: 'localhost', port: 8082, maxConnections: 10 });

    sessionManager = new SessionManager({ sessionTimeout: 600 });
    sessionManager.setServerPool(serverPool);

    proxyManager = new ProxyManager({
      proxyOptions: {
        timeout: 5000,
        proxyTimeout: 5000
      }
    });
    proxyManager.setSessionManager(sessionManager);

    mockCreateProxyMiddleware = require('http-proxy-middleware').createProxyMiddleware;
  });

  describe('initialization', () => {
    test('should create proxy manager with default config', () => {
      const manager = new ProxyManager();
      expect(manager.config.proxyOptions).toMatchObject({
        changeOrigin: true,
        timeout: 30000,
        proxyTimeout: 30000
      });
      expect(manager.sessionManager).toBeNull();
    });

    test('should create proxy manager with custom config', () => {
      const manager = new ProxyManager({
        proxyOptions: {
          timeout: 10000,
          proxyTimeout: 15000,
          changeOrigin: false
        }
      });
      expect(manager.config.proxyOptions).toMatchObject({
        timeout: 10000,
        proxyTimeout: 15000,
        changeOrigin: false
      });
    });

    test('should set session manager', () => {
      const manager = new ProxyManager();
      manager.setSessionManager(sessionManager);
      expect(manager.sessionManager).toBe(sessionManager);
    });
  });

  describe('proxy middleware caching', () => {
    test('should cache proxy middleware instances', () => {
      const middleware1 = proxyManager.getProxyMiddleware('localhost', 8081);
      const middleware2 = proxyManager.getProxyMiddleware('localhost', 8081);
      const middleware3 = proxyManager.getProxyMiddleware('localhost', 8082);

      expect(middleware1).toBe(middleware2); // Same host:port should return same instance
      expect(middleware1).not.toBe(middleware3); // Different host:port should return different instance

      expect(mockCreateProxyMiddleware).toHaveBeenCalledTimes(2);
    });

    test('should create proxy middleware with correct options', () => {
      proxyManager.getProxyMiddleware('localhost', 8081);

      expect(mockCreateProxyMiddleware).toHaveBeenCalledWith(
        expect.objectContaining({
          target: 'http://localhost:8081',
          timeout: 5000,
          proxyTimeout: 5000
        })
      );
    });
  });

  describe('request handling', () => {
    let req, res, next;

    beforeEach(() => {
      req = {
        method: 'GET',
        path: '/api/test',
        url: '/api/test',
        headers: {},
        cookies: {},
        query: {},
        ip: '127.0.0.1',
        connection: { remoteAddress: '127.0.0.1' }
      };
      res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
        cookie: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        clearCookie: jest.fn().mockReturnThis()
      };
      next = jest.fn();
    });

    test('should return error when session manager not set', () => {
      const manager = new ProxyManager();
      manager.handleRequest(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Session manager not initialized'
      });
    });

    test('should create new session when no session exists', () => {
      req.headers['user-agent'] = 'TestAgent';

      proxyManager.handleRequest(req, res, next);

      // Should create session
      expect(sessionManager.getSessionCount()).toBe(1);
      expect(res.cookie).toHaveBeenCalledWith(
        'sessionId',
        expect.any(String),
        expect.objectContaining({
          maxAge: 600000, // 600 seconds * 1000
          httpOnly: true,
          sameSite: 'strict'
        })
      );
      expect(res.set).toHaveBeenCalledWith('X-Session-Id', expect.any(String));

      // Should call proxy middleware
      expect(next).not.toHaveBeenCalled(); // Proxy middleware should handle response
    });

    test('should use existing session from cookie', () => {
      // Create a session first
      const session = sessionManager.createSession({ userId: 'user1' });

      req.cookies.sessionId = session.sessionId;
      req.headers['user-agent'] = 'TestAgent';

      const getSessionSpy = jest.spyOn(sessionManager, 'getSessionServer');
      const updateActivitySpy = jest.spyOn(sessionManager, 'updateLastActivity');

      proxyManager.handleRequest(req, res, next);

      expect(getSessionSpy).toHaveBeenCalledWith(session.sessionId);
      expect(updateActivitySpy).toHaveBeenCalledWith(session.sessionId);

      // Should not create new session or set cookie
      expect(sessionManager.getSessionCount()).toBe(1);
      expect(res.cookie).not.toHaveBeenCalled();

      getSessionSpy.mockRestore();
      updateActivitySpy.mockRestore();
    });

    test('should use existing session from authorization header', () => {
      const session = sessionManager.createSession({ userId: 'user1' });

      req.headers.authorization = `Session ${session.sessionId}`;
      req.headers['user-agent'] = 'TestAgent';

      proxyManager.handleRequest(req, res, next);

      // Should not create new session
      expect(sessionManager.getSessionCount()).toBe(1);
      expect(res.cookie).not.toHaveBeenCalled();
    });

    test('should use existing session from query parameter', () => {
      const session = sessionManager.createSession({ userId: 'user1' });

      req.query.sessionId = session.sessionId;
      req.headers['user-agent'] = 'TestAgent';

      proxyManager.handleRequest(req, res, next);

      // Should not create new session
      expect(sessionManager.getSessionCount()).toBe(1);
      expect(res.cookie).not.toHaveBeenCalled();
    });

    test('should return 503 when no servers available', () => {
      // Fill all servers
      for (let i = 0; i < 20; i++) {
        const assignment = serverPool.assignUser();
        if (!assignment) break;
      }

      req.headers['user-agent'] = 'TestAgent';

      proxyManager.handleRequest(req, res, next);

      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Service Unavailable',
        message: 'Unable to create session or assign server',
        details: expect.any(String)
      });
    });

    test('should attach session info to request object', () => {
      const session = sessionManager.createSession({ userId: 'user1' });
      req.cookies.sessionId = session.sessionId;

      // Mock the proxy middleware to check req object
      const mockProxy = jest.fn((req, res, next) => {
        expect(req.sessionId).toBe(session.sessionId);
        expect(req.serverInfo).toEqual(expect.objectContaining({
          id: expect.stringMatching(/server(1|2)/),
          host: 'localhost',
          port: expect.any(Number)
        }));
        // Mock response
        res.status(200).json({ proxied: true });
      });
      mockCreateProxyMiddleware.mockReturnValueOnce(mockProxy);

      // Clear cache to force new middleware creation
      proxyManager.clearProxyCache();

      proxyManager.handleRequest(req, res, next);

      expect(mockProxy).toHaveBeenCalled();
    });
  });

  describe('health check middleware', () => {
    let req, res, next;

    beforeEach(() => {
      req = { path: '/health' };
      res = { json: jest.fn() };
      next = jest.fn();
    });

    test('should respond to health check', () => {
      const middleware = proxyManager.healthCheck();
      middleware(req, res, next);

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'ok',
          timestamp: expect.any(String),
          proxy: expect.any(Object),
          sessions: expect.any(Object),
          proxyCacheSize: expect.any(Number)
        })
      );
      expect(next).not.toHaveBeenCalled();
    });

    test('should pass through non-health check requests', () => {
      req.path = '/api/test';

      const middleware = proxyManager.healthCheck();
      middleware(req, res, next);

      expect(res.json).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalled();
    });

    test('should handle healthz endpoint', () => {
      req.path = '/healthz';

      const middleware = proxyManager.healthCheck();
      middleware(req, res, next);

      expect(res.json).toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('session API middleware', () => {
    let req, res, next;

    beforeEach(() => {
      req = {
        path: '/api/session/info',
        cookies: {},
        headers: {},
        query: {}
      };
      res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
        clearCookie: jest.fn().mockReturnThis()
      };
      next = jest.fn();
    });

    test('should return error when session manager not available', () => {
      const manager = new ProxyManager();
      const middleware = manager.sessionApi();
      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Session manager not available'
      });
    });

    test('should pass through non-session API requests', () => {
      req.path = '/api/other';

      const middleware = proxyManager.sessionApi();
      middleware(req, res, next);

      expect(res.status).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalled();
    });

    describe('session info endpoint', () => {
      test('should return session info', () => {
        const session = sessionManager.createSession({ userId: 'user1' });
        req.cookies.sessionId = session.sessionId;

        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({
            id: session.sessionId,
            serverId: 'server1'
          })
        );
      });

      test('should return 400 when no session ID', () => {
        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({
          error: 'Session ID required'
        });
      });

      test('should return 404 when session not found', () => {
        req.cookies.sessionId = 'nonexistent';

        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({
          error: 'Session not found'
        });
      });
    });

    describe('session refresh endpoint', () => {
      beforeEach(() => {
        req.path = '/api/session/refresh';
      });

      test('should refresh session', () => {
        const session = sessionManager.createSession({ userId: 'user1' });
        req.cookies.sessionId = session.sessionId;

        const extendSpy = jest.spyOn(sessionManager, 'extendSession');

        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(extendSpy).toHaveBeenCalledWith(session.sessionId);
        expect(res.json).toHaveBeenCalledWith({
          message: 'Session refreshed',
          sessionId: session.sessionId
        });

        extendSpy.mockRestore();
      });

      test('should return 404 when session not found', () => {
        req.cookies.sessionId = 'nonexistent';

        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({
          error: 'Session not found'
        });
      });
    });

    describe('session logout endpoint', () => {
      beforeEach(() => {
        req.path = '/api/session/logout';
      });

      test('should logout and clear cookie', () => {
        const session = sessionManager.createSession({ userId: 'user1' });
        req.cookies.sessionId = session.sessionId;

        const deleteSpy = jest.spyOn(sessionManager, 'deleteSession');

        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(deleteSpy).toHaveBeenCalledWith(session.sessionId);
        expect(res.clearCookie).toHaveBeenCalledWith('sessionId');
        expect(res.json).toHaveBeenCalledWith({
          message: 'Logged out'
        });

        deleteSpy.mockRestore();
      });

      test('should handle logout without session ID', () => {
        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(res.json).toHaveBeenCalledWith({
          message: 'Logged out'
        });
      });
    });

    describe('session stats endpoint', () => {
      beforeEach(() => {
        req.path = '/api/session/stats';
      });

      test('should return session statistics', () => {
        sessionManager.createSession({ userId: 'user1' });
        sessionManager.createSession({ userId: 'user2' });

        const getStatsSpy = jest.spyOn(sessionManager, 'getStats');

        const middleware = proxyManager.sessionApi();
        middleware(req, res, next);

        expect(getStatsSpy).toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({
            totalSessions: 2
          })
        );

        getStatsSpy.mockRestore();
      });
    });

    test('should return 404 for unknown session API endpoint', () => {
      req.path = '/api/session/unknown';

      const middleware = proxyManager.sessionApi();
      middleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({
        error: 'API endpoint not found'
      });
    });
  });

  describe('statistics and utilities', () => {
    test('should get statistics', () => {
      const stats = proxyManager.getStats();

      expect(stats).toEqual({
        proxyCacheSize: 0,
        config: {
          timeout: 5000,
          proxyTimeout: 5000
        }
      });
    });

    test('should clear proxy cache', () => {
      // Create some cached entries
      proxyManager.getProxyMiddleware('localhost', 8081);
      proxyManager.getProxyMiddleware('localhost', 8082);

      expect(proxyManager.getStats().proxyCacheSize).toBe(2);

      proxyManager.clearProxyCache();

      expect(proxyManager.getStats().proxyCacheSize).toBe(0);
    });

    test('should get middleware collection', () => {
      const middleware = proxyManager.getMiddleware();

      expect(middleware).toHaveProperty('proxy');
      expect(middleware).toHaveProperty('healthCheck');
      expect(middleware).toHaveProperty('sessionApi');

      expect(typeof middleware.proxy).toBe('function');
      expect(typeof middleware.healthCheck).toBe('function');
      expect(typeof middleware.sessionApi).toBe('function');
    });
  });

  describe('edge cases', () => {
    test('should handle multiple session ID sources with priority', () => {
      const session1 = sessionManager.createSession({ userId: 'user1' });
      const session2 = sessionManager.createSession({ userId: 'user2' });

      // Create new request object for this test
      const testReq = {
        method: 'GET',
        path: '/api/test',
        url: '/api/test',
        headers: {
          authorization: `Session ${session2.sessionId}`,
          'user-agent': 'TestAgent'
        },
        cookies: { sessionId: session1.sessionId },
        query: { sessionId: 'another-session' },
        ip: '127.0.0.1',
        connection: { remoteAddress: '127.0.0.1' }
      };

      const testRes = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
        cookie: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        clearCookie: jest.fn().mockReturnThis()
      };

      const getSessionSpy = jest.spyOn(sessionManager, 'getSessionServer');

      proxyManager.handleRequest(testReq, testRes, jest.fn());

      expect(getSessionSpy).toHaveBeenCalledWith(session1.sessionId);

      getSessionSpy.mockRestore();
    });

    test('should handle malformed authorization header', () => {
      // Create new request object for this test
      const testReq = {
        method: 'GET',
        path: '/api/test',
        url: '/api/test',
        headers: {
          authorization: 'Bearer token', // Not "Session " prefix
          'user-agent': 'TestAgent'
        },
        cookies: {},
        query: {},
        ip: '127.0.0.1',
        connection: { remoteAddress: '127.0.0.1' }
      };

      const testRes = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
        cookie: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        clearCookie: jest.fn().mockReturnThis()
      };

      // Should create new session
      proxyManager.handleRequest(testReq, testRes, jest.fn());

      expect(sessionManager.getSessionCount()).toBe(1);
    });

    test('should handle concurrent proxy cache access', () => {
      const host = 'localhost';
      const port = 8081;

      // Simulate concurrent access
      const middleware1 = proxyManager.getProxyMiddleware(host, port);
      const middleware2 = proxyManager.getProxyMiddleware(host, port);
      const middleware3 = proxyManager.getProxyMiddleware(host, port);

      expect(middleware1).toBe(middleware2);
      expect(middleware2).toBe(middleware3);
      expect(mockCreateProxyMiddleware).toHaveBeenCalledTimes(1);
    });
  });
});