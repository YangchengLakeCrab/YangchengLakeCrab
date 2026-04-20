const ConfigManager = require('../../src/utils/ConfigManager');

describe('ConfigManager', () => {
  let configManager;

  beforeEach(() => {
    // Clear environment variables
    delete process.env.PORT;
    delete process.env.HOST;
    delete process.env.SESSION_TIMEOUT;
    delete process.env.DEFAULT_MAX_CONNECTIONS;
    delete process.env.SERVERS;

    configManager = new ConfigManager();
  });

  describe('initialization', () => {
    test('should create config manager with default values', () => {
      const config = configManager.getAll();

      expect(config.server.port).toBe(3000);
      expect(config.server.host).toBe('0.0.0.0');
      expect(config.server.trustProxy).toBe(false);

      expect(config.session.timeout).toBe(3600);
      expect(config.session.checkPeriod).toBe(600);

      expect(config.serverPool.defaultMaxConnections).toBe(100);
      expect(config.serverPool.healthCheckInterval).toBe(30000);

      expect(config.proxy.timeout).toBe(30000);
      expect(config.proxy.proxyTimeout).toBe(30000);

      expect(config.logging.level).toBe('info');
      expect(config.monitoring.enableMetrics).toBe(true);
    });
  });

  describe('environment variable loading', () => {
    test('should load configuration from environment variables', () => {
      process.env.PORT = '8080';
      process.env.HOST = '127.0.0.1';
      process.env.TRUST_PROXY = 'true';
      process.env.SESSION_TIMEOUT = '1800';
      process.env.DEFAULT_MAX_CONNECTIONS = '200';
      process.env.LOG_LEVEL = 'debug';
      process.env.ENABLE_METRICS = 'false';

      configManager.loadFromEnv();
      const config = configManager.getAll();

      expect(config.server.port).toBe(8080);
      expect(config.server.host).toBe('127.0.0.1');
      expect(config.server.trustProxy).toBe(true);

      expect(config.session.timeout).toBe(1800);

      expect(config.serverPool.defaultMaxConnections).toBe(200);

      expect(config.logging.level).toBe('debug');
      expect(config.monitoring.enableMetrics).toBe(false);
    });

    test('should handle numeric environment variables', () => {
      process.env.PORT = '8080';
      process.env.SESSION_TIMEOUT = '7200';
      process.env.DEFAULT_MAX_CONNECTIONS = '500';

      configManager.loadFromEnv();
      const config = configManager.getAll();

      expect(config.server.port).toBe(8080);
      expect(typeof config.server.port).toBe('number');

      expect(config.session.timeout).toBe(7200);
      expect(typeof config.session.timeout).toBe('number');

      expect(config.serverPool.defaultMaxConnections).toBe(500);
      expect(typeof config.serverPool.defaultMaxConnections).toBe('number');
    });

    test('should handle boolean environment variables', () => {
      process.env.TRUST_PROXY = 'true';
      process.env.AUTO_ADD_SERVERS = 'false';
      process.env.PROXY_CHANGE_ORIGIN = 'false';
      process.env.ENABLE_METRICS = 'true';

      configManager.loadFromEnv();
      const config = configManager.getAll();

      expect(config.server.trustProxy).toBe(true);
      expect(config.serverPool.autoAddServers).toBe(false);
      expect(config.proxy.changeOrigin).toBe(false);
      expect(config.monitoring.enableMetrics).toBe(true);
    });

    test('should handle session cookie secure flag based on NODE_ENV', () => {
      // Test production environment
      process.env.NODE_ENV = 'production';
      configManager = new ConfigManager();
      expect(configManager.get('session.cookie.secure')).toBe(true);

      // Test development environment
      process.env.NODE_ENV = 'development';
      configManager = new ConfigManager();
      expect(configManager.get('session.cookie.secure')).toBe(false);

      // Test explicit override
      process.env.SESSION_COOKIE_SECURE = 'true';
      configManager.loadFromEnv();
      expect(configManager.get('session.cookie.secure')).toBe(true);
    });
  });

  describe('object configuration loading', () => {
    test('should load configuration from object', () => {
      const customConfig = {
        server: {
          port: 4000,
          host: 'localhost'
        },
        session: {
          timeout: 7200,
          cookie: {
            secure: true
          }
        }
      };

      configManager.loadFromObject(customConfig);
      const config = configManager.getAll();

      expect(config.server.port).toBe(4000);
      expect(config.server.host).toBe('localhost');
      expect(config.session.timeout).toBe(7200);
      expect(config.session.cookie.secure).toBe(true);

      // Other values should remain default
      expect(config.serverPool.defaultMaxConnections).toBe(100);
      expect(config.logging.level).toBe('info');
    });

    test('should deep merge nested objects', () => {
      const customConfig = {
        server: {
          port: 4000
        },
        session: {
          cookie: {
            secure: true,
            sameSite: 'lax'
          }
        }
      };

      configManager.loadFromObject(customConfig);
      const config = configManager.getAll();

      expect(config.server.port).toBe(4000);
      expect(config.server.host).toBe('0.0.0.0'); // Default preserved
      expect(config.session.cookie.secure).toBe(true);
      expect(config.session.cookie.sameSite).toBe('lax');
      expect(config.session.cookie.httpOnly).toBe(true); // Default preserved
    });

    test('should handle empty object', () => {
      configManager.loadFromObject({});
      const config = configManager.getAll();

      // Should keep default values
      expect(config.server.port).toBe(3000);
      expect(config.session.timeout).toBe(3600);
    });

    test('should handle null or undefined', () => {
      configManager.loadFromObject(null);
      configManager.loadFromObject(undefined);

      const config = configManager.getAll();
      expect(config.server.port).toBe(3000); // Default unchanged
    });
  });

  describe('configuration access', () => {
    test('should get configuration by path', () => {
      expect(configManager.get('server.port')).toBe(3000);
      expect(configManager.get('session.timeout')).toBe(3600);
      expect(configManager.get('serverPool.defaultMaxConnections')).toBe(100);
      expect(configManager.get('logging.level')).toBe('info');
    });

    test('should return undefined for non-existent path', () => {
      expect(configManager.get('nonexistent')).toBeUndefined();
      expect(configManager.get('server.nonexistent')).toBeUndefined();
      expect(configManager.get('nonexistent.nested')).toBeUndefined();
    });

    test('should set configuration by path', () => {
      configManager.set('server.port', 4000);
      configManager.set('session.timeout', 1800);
      configManager.set('serverPool.customSetting', 'value');

      expect(configManager.get('server.port')).toBe(4000);
      expect(configManager.get('session.timeout')).toBe(1800);
      expect(configManager.get('serverPool.customSetting')).toBe('value');
    });

    test('should create nested paths when setting', () => {
      configManager.set('custom.nested.path', 'value');

      expect(configManager.get('custom.nested.path')).toBe('value');
    });

    test('should get all configuration', () => {
      const allConfig = configManager.getAll();

      expect(allConfig).toHaveProperty('server');
      expect(allConfig).toHaveProperty('session');
      expect(allConfig).toHaveProperty('serverPool');
      expect(allConfig).toHaveProperty('proxy');
      expect(allConfig).toHaveProperty('logging');
      expect(allConfig).toHaveProperty('monitoring');

      // Should be a deep copy
      allConfig.server.port = 9999;
      expect(configManager.get('server.port')).toBe(3000); // Original unchanged
    });
  });

  describe('configuration validation', () => {
    test('should validate correct configuration', () => {
      const errors = configManager.validate();
      expect(errors).toHaveLength(0);
    });

    test('should validate server port', () => {
      configManager.set('server.port', 0);
      expect(configManager.validate()).toContain('server.port must be a number between 1 and 65535');

      configManager.set('server.port', 65536);
      expect(configManager.validate()).toContain('server.port must be a number between 1 and 65535');

      configManager.set('server.port', 'not-a-number');
      expect(configManager.validate()).toContain('server.port must be a number between 1 and 65535');

      configManager.set('server.port', 8080);
      expect(configManager.validate()).not.toContain('server.port must be a number between 1 and 65535');
    });

    test('should validate session timeout', () => {
      configManager.set('session.timeout', 0);
      expect(configManager.validate()).toContain('session.timeout must be a positive number');

      configManager.set('session.timeout', -100);
      expect(configManager.validate()).toContain('session.timeout must be a positive number');

      configManager.set('session.timeout', 'invalid');
      expect(configManager.validate()).toContain('session.timeout must be a positive number');

      configManager.set('session.timeout', 3600);
      expect(configManager.validate()).not.toContain('session.timeout must be a positive number');
    });

    test('should validate max connections', () => {
      configManager.set('serverPool.defaultMaxConnections', 0);
      expect(configManager.validate()).toContain('serverPool.defaultMaxConnections must be a positive number');

      configManager.set('serverPool.defaultMaxConnections', -50);
      expect(configManager.validate()).toContain('serverPool.defaultMaxConnections must be a positive number');

      configManager.set('serverPool.defaultMaxConnections', 'invalid');
      expect(configManager.validate()).toContain('serverPool.defaultMaxConnections must be a positive number');

      configManager.set('serverPool.defaultMaxConnections', 100);
      expect(configManager.validate()).not.toContain('serverPool.defaultMaxConnections must be a positive number');
    });

    test('should validate health check interval', () => {
      configManager.set('serverPool.healthCheckInterval', 0);
      expect(configManager.validate()).toContain('serverPool.healthCheckInterval must be a positive number');

      configManager.set('serverPool.healthCheckInterval', -1000);
      expect(configManager.validate()).toContain('serverPool.healthCheckInterval must be a positive number');

      configManager.set('serverPool.healthCheckInterval', 30000);
      expect(configManager.validate()).not.toContain('serverPool.healthCheckInterval must be a positive number');
    });

    test('should return multiple validation errors', () => {
      configManager.set('server.port', 0);
      configManager.set('session.timeout', -100);
      configManager.set('serverPool.defaultMaxConnections', 0);

      const errors = configManager.validate();
      expect(errors).toHaveLength(3);
      expect(errors).toContain('server.port must be a number between 1 and 65535');
      expect(errors).toContain('session.timeout must be a positive number');
      expect(errors).toContain('serverPool.defaultMaxConnections must be a positive number');
    });
  });

  describe('server configuration', () => {
    test('should get default servers', () => {
      const servers = configManager.getServers();

      expect(servers).toHaveLength(3);
      expect(servers[0]).toMatchObject({
        id: 'server1',
        host: 'localhost',
        port: 8081,
        maxConnections: 100
      });
    });

    test('should get servers from environment variable', () => {
      const serversJson = JSON.stringify([
        { id: 'custom1', host: 'server1.example.com', port: 80, maxConnections: 50 },
        { id: 'custom2', host: 'server2.example.com', port: 443, maxConnections: 100 }
      ]);

      process.env.SERVERS = serversJson;
      const servers = configManager.getServers();

      expect(servers).toHaveLength(2);
      expect(servers[0]).toMatchObject({
        id: 'custom1',
        host: 'server1.example.com',
        port: 80,
        maxConnections: 50
      });
    });

    test('should handle invalid servers JSON', () => {
      const consoleError = jest.spyOn(console, 'error').mockImplementation();

      process.env.SERVERS = 'invalid json';
      const servers = configManager.getServers();

      // Should fall back to default servers
      expect(servers).toHaveLength(3);
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to parse SERVERS environment variable:',
        expect.any(Error)
      );

      consoleError.mockRestore();
    });

    test('should handle non-array servers', () => {
      process.env.SERVERS = JSON.stringify({ not: 'an array' });
      const servers = configManager.getServers();

      // Should fall back to default servers
      expect(servers).toHaveLength(3);
    });
  });

  describe('environment variable export', () => {
    test('should export configuration as environment variables', () => {
      configManager.set('server.port', 8080);
      configManager.set('session.timeout', 1800);
      configManager.set('serverPool.defaultMaxConnections', 200);
      configManager.set('logging.level', 'debug');
      configManager.set('monitoring.enableMetrics', false);

      const envVars = configManager.toEnvVars();

      expect(envVars.PORT).toBe(8080);
      expect(envVars.SESSION_TIMEOUT).toBe(1800);
      expect(envVars.DEFAULT_MAX_CONNECTIONS).toBe(200);
      expect(envVars.LOG_LEVEL).toBe('debug');
      expect(envVars.ENABLE_METRICS).toBe(false);
    });
  });

  describe('configuration summary', () => {
    test('should get configuration summary', () => {
      const summary = configManager.getSummary();

      expect(summary).toMatchObject({
        server: {
          port: 3000,
          host: '0.0.0.0'
        },
        session: {
          timeout: 3600,
          checkPeriod: 600
        },
        serverPool: {
          defaultMaxConnections: 100,
          healthCheckInterval: 30000
        },
        proxy: {
          timeout: 30000,
          proxyTimeout: 30000
        },
        logging: {
          level: 'info'
        },
        monitoring: {
          enableMetrics: true,
          enableHealthCheck: true
        }
      });
    });
  });

  describe('edge cases', () => {
    test('should handle deep merge with arrays', () => {
      const customConfig = {
        server: {
          port: 4000
        },
        // Arrays should replace, not merge
        someArray: [1, 2, 3]
      };

      configManager.loadFromObject(customConfig);
      const config = configManager.getAll();

      expect(config.server.port).toBe(4000);
      expect(config.someArray).toEqual([1, 2, 3]);
    });

    test('should handle configuration with special characters in path', () => {
      configManager.set('special.path.with.dots', 'value1');
      configManager.set('special-path-with-dashes', 'value2');

      expect(configManager.get('special.path.with.dots')).toBe('value1');
      expect(configManager.get('special-path-with-dashes')).toBe('value2');
    });

    test('should handle reloading configuration multiple times', () => {
      configManager.loadFromObject({ server: { port: 4000 } });
      expect(configManager.get('server.port')).toBe(4000);

      configManager.loadFromObject({ server: { port: 5000 } });
      expect(configManager.get('server.port')).toBe(5000);

      configManager.loadFromEnv(); // Should not affect port since no env var set
      expect(configManager.get('server.port')).toBe(5000);
    });

    test('should handle mixed configuration sources', () => {
      // Set via object
      configManager.loadFromObject({
        server: { port: 4000 },
        session: { timeout: 1800 }
      });

      // Set via environment
      process.env.DEFAULT_MAX_CONNECTIONS = '200';
      process.env.LOG_LEVEL = 'debug';
      configManager.loadFromEnv();

      const config = configManager.getAll();

      expect(config.server.port).toBe(4000); // From object
      expect(config.session.timeout).toBe(1800); // From object
      expect(config.serverPool.defaultMaxConnections).toBe(200); // From env
      expect(config.logging.level).toBe('debug'); // From env
    });
  });
});