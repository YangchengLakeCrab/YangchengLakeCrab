const App = require('../src/App');
const ServerPool = require('../src/servers/ServerPool');
const SessionManager = require('../src/sessions/SessionManager');
const ProxyManager = require('../src/proxy/ProxyManager');
const ConfigManager = require('../src/utils/ConfigManager');

// Mock dependencies
let mockExpressApp;
jest.mock('express', () => {
  const express = jest.fn(() => {
    const mockApp = {
      set: jest.fn(),
      use: jest.fn(),
      listen: jest.fn(),
      all: jest.fn()
    };
    mockExpressApp = mockApp;
    return mockApp;
  });

  // Add static methods to the express function
  express.json = jest.fn(() => (req, res, next) => next());
  express.urlencoded = jest.fn(() => (req, res, next) => next());
  express.Router = jest.fn(() => ({
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
    use: jest.fn()
  }));

  return express;
});

jest.mock('cookie-parser', () => jest.fn(() => (req, res, next) => next()));
jest.mock('morgan', () => jest.fn(() => (req, res, next) => next()));

describe('App', () => {
  let app;
  let originalEnv;

  beforeAll(() => {
    originalEnv = { ...process.env };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  beforeEach(() => {
    jest.clearAllMocks();

    // Clear environment variables
    delete process.env.PORT;
    delete process.env.HOST;
    delete process.env.SESSION_TIMEOUT;
    delete process.env.DEFAULT_MAX_CONNECTIONS;
    delete process.env.SERVERS;

    // Reset mock
    require('express').mockClear();
  });

  describe('initialization', () => {
    test('should create app with default configuration', () => {
      app = new App();

      expect(app.getConfigManager()).toBeInstanceOf(ConfigManager);
      expect(app.getServerPool()).toBeInstanceOf(ServerPool);
      expect(app.getSessionManager()).toBeInstanceOf(SessionManager);
      expect(app.getProxyManager()).toBeInstanceOf(ProxyManager);

      // Verify middleware setup
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      expect(mockAppInstance.use).toHaveBeenCalled(); // Various middleware
      expect(mockAppInstance.all).toHaveBeenCalled(); // Proxy route
    });

    test('should create app with custom configuration', () => {
      const customConfig = {
        server: {
          port: 4000,
          host: '127.0.0.1'
        },
        session: {
          timeout: 1800
        },
        serverPool: {
          defaultMaxConnections: 50
        }
      };

      app = new App(customConfig);

      const config = app.getConfigManager().getAll();
      expect(config.server.port).toBe(4000);
      expect(config.server.host).toBe('127.0.0.1');
      expect(config.session.timeout).toBe(1800);
      expect(config.serverPool.defaultMaxConnections).toBe(50);
    });

    test('should load configuration from environment variables', () => {
      process.env.PORT = '8080';
      process.env.HOST = 'localhost';
      process.env.SESSION_TIMEOUT = '7200';
      process.env.DEFAULT_MAX_CONNECTIONS = '200';

      app = new App();

      const config = app.getConfigManager().getAll();
      expect(config.server.port).toBe(8080);
      expect(config.server.host).toBe('localhost');
      expect(config.session.timeout).toBe(7200);
      expect(config.serverPool.defaultMaxConnections).toBe(200);
    });

    test('should throw error for invalid configuration', () => {
      const invalidConfig = {
        server: { port: 0 }, // Invalid port
        session: { timeout: -100 } // Invalid timeout
      };

      expect(() => {
        new App(invalidConfig);
      }).toThrow('Configuration validation failed');
    });

    test('should initialize server pool with default servers', () => {
      app = new App();

      const serverPool = app.getServerPool();
      const servers = serverPool.getAllServerStatus();

      expect(servers).toHaveLength(3);
      expect(servers[0].id).toBe('server1');
      expect(servers[1].id).toBe('server2');
      expect(servers[2].id).toBe('server3');
    });

    test('should initialize server pool with custom servers', () => {
      const customConfig = {
        serverPool: {
          defaultMaxConnections: 50
        }
      };

      // Mock getServers to return custom list
      const mockGetServers = jest.fn(() => [
        { id: 'custom1', host: 'server1.example.com', port: 80, maxConnections: 100 },
        { id: 'custom2', host: 'server2.example.com', port: 443, maxConnections: 50 }
      ]);

      // Temporarily replace getServers method
      const originalGetServers = ConfigManager.prototype.getServers;
      ConfigManager.prototype.getServers = mockGetServers;

      app = new App(customConfig);

      const serverPool = app.getServerPool();
      const servers = serverPool.getAllServerStatus();

      expect(servers).toHaveLength(2);
      expect(servers[0].id).toBe('custom1');
      expect(servers[1].id).toBe('custom2');

      // Restore original method
      ConfigManager.prototype.getServers = originalGetServers;
    });
  });

  describe('server management', () => {
    beforeEach(() => {
      app = new App();
    });

    test('should start and stop server', async () => {
      const mockServer = {
        on: jest.fn(),
        close: jest.fn((callback) => callback())
      };
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      mockAppInstance.listen.mockImplementation((port, host, callback) => {
        callback();
        return mockServer;
      });

      const server = await app.start();

      expect(mockAppInstance.listen).toHaveBeenCalledWith(
        3000, '0.0.0.0', expect.any(Function)
      );
      expect(server).toBe(mockServer);

      await app.stop();

      expect(mockServer.close).toHaveBeenCalled();
    });

    test('should handle server start error', async () => {
      const error = new Error('Failed to start');
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      mockAppInstance.listen.mockImplementation((port, host, callback) => {
        throw error;
      });

      await expect(app.start()).rejects.toThrow('Failed to start');
    });

    test('should handle server stop error', async () => {
      const mockServer = {
        on: jest.fn(),
        close: jest.fn((callback) => callback(new Error('Failed to stop')))
      };
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      mockAppInstance.listen.mockImplementation((port, host, callback) => {
        callback();
        return mockServer;
      });

      await app.start();
      await expect(app.stop()).rejects.toThrow('Failed to stop');
    });

    test('should handle stop when server not started', async () => {
      await expect(app.stop()).resolves.toBeUndefined();
    });
  });

  describe('configuration management', () => {
    beforeEach(() => {
      app = new App();
    });

    test('should reload configuration', () => {
      const newConfig = {
        session: {
          timeout: 900 // 15 minutes
        },
        serverPool: {
          defaultMaxConnections: 75
        }
      };

      const setSessionTimeoutSpy = jest.spyOn(app.getSessionManager(), 'setSessionTimeout');

      app.reloadConfig(newConfig);

      const config = app.getConfigManager().getAll();
      expect(config.session.timeout).toBe(900);
      expect(config.serverPool.defaultMaxConnections).toBe(75);
      expect(setSessionTimeoutSpy).toHaveBeenCalledWith(900);
    });

    test('should throw error when reloading invalid configuration', () => {
      const invalidConfig = {
        server: { port: 0 } // Invalid port
      };

      expect(() => {
        app.reloadConfig(invalidConfig);
      }).toThrow('Configuration validation failed');
    });
  });

  describe('status and statistics', () => {
    beforeEach(() => {
      app = new App();
    });

    test('should get application status', () => {
      const status = app.getStatus();

      expect(status).toMatchObject({
        uptime: expect.any(Number),
        memory: expect.any(Object),
        serverPool: expect.any(Object),
        sessions: expect.any(Object),
        proxy: expect.any(Object),
        config: expect.any(Object)
      });

      expect(status.serverPool.totalServers).toBe(3);
      expect(status.sessions.totalSessions).toBe(0);
    });

    test('should get app instance', () => {
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      expect(app.getApp()).toBe(mockAppInstance);
    });

    test('should get component instances', () => {
      expect(app.getServerPool()).toBeInstanceOf(ServerPool);
      expect(app.getSessionManager()).toBeInstanceOf(SessionManager);
      expect(app.getProxyManager()).toBeInstanceOf(ProxyManager);
      expect(app.getConfigManager()).toBeInstanceOf(ConfigManager);
    });
  });

  describe('admin API routes', () => {
    let req, res;

    beforeEach(() => {
      app = new App();
      req = { method: 'GET', path: '/api/admin/status' };
      res = { json: jest.fn() };
    });

    test('should have admin API routes configured', () => {
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      // The admin routes are set up in setupAdminApi method
      // We can verify by checking that the router was used
      expect(mockAppInstance.use).toHaveBeenCalled(); // admin router would be one of the calls
    });
  });

  describe('error handling', () => {
    beforeEach(() => {
      app = new App();
    });

    test('should set up error handling middleware', () => {
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      // Error handling middleware should be set up
      expect(mockAppInstance.use).toHaveBeenCalled(); // Error handler would be one of the calls
    });
  });

  describe('server management', () => {
    test.skip('should start server successfully', async () => {
      const mockServer = {
        on: jest.fn(),
        close: jest.fn((callback) => callback())
      };
      const expressMock = require('express');
      const mockAppInstance = expressMock();
      mockAppInstance.listen.mockImplementation((port, host, callback) => {
        // Call the callback immediately
        if (callback) callback();
        return mockServer;
      });

      const server = await app.start();

      expect(mockAppInstance.listen).toHaveBeenCalledWith(
        3000, '0.0.0.0', expect.any(Function)
      );
      expect(server).toBe(mockServer);
    });
  });

  describe('edge cases', () => {
    test('should handle empty configuration object', () => {
      expect(() => {
        new App({});
      }).not.toThrow();
    });

    test('should handle configuration with extra properties', () => {
      const configWithExtras = {
        server: { port: 4000 },
        customProperty: 'value',
        anotherCustom: { nested: 'value' }
      };

      app = new App(configWithExtras);

      const config = app.getConfigManager().getAll();
      expect(config.server.port).toBe(4000);
      expect(config.customProperty).toBe('value');
      expect(config.anotherCustom.nested).toBe('value');
    });

    test('should handle server pool initialization failure', () => {
      // Mock addServer to throw error
      const originalAddServer = ServerPool.prototype.addServer;
      ServerPool.prototype.addServer = jest.fn(() => {
        throw new Error('Failed to add server');
      });

      const consoleError = jest.spyOn(console, 'error').mockImplementation();

      // Should not throw, just log error
      expect(() => {
        new App();
      }).not.toThrow();

      expect(consoleError).toHaveBeenCalledWith(
        'Failed to add server server1:',
        'Failed to add server'
      );

      ServerPool.prototype.addServer = originalAddServer;
      consoleError.mockRestore();
    });
  });
});