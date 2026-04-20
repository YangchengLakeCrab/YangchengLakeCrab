/**
 * 配置管理器
 * 管理应用程序配置
 */
class ConfigManager {
  constructor() {
    this.config = {
      // 服务器配置
      server: {
        port: 3000,
        host: '0.0.0.0',
        trustProxy: false
      },

      // 会话配置
      session: {
        timeout: 3600, // 1小时，单位秒
        checkPeriod: 600, // 10分钟
        cookie: {
          name: 'sessionId',
          httpOnly: true,
          sameSite: 'strict',
          secure: process.env.NODE_ENV === 'production'
        }
      },

      // 服务器池配置
      serverPool: {
        defaultMaxConnections: 100,
        healthCheckInterval: 30000, // 30秒
        autoAddServers: false
      },

      // 代理配置
      proxy: {
        timeout: 30000,
        proxyTimeout: 30000,
        changeOrigin: true,
        followRedirects: false
      },

      // 日志配置
      logging: {
        level: 'info',
        format: 'combined'
      },

      // 监控配置
      monitoring: {
        enableMetrics: true,
        metricsPort: 9090,
        enableHealthCheck: true
      }
    };
  }

  /**
   * 从环境变量加载配置
   */
  loadFromEnv() {
    // 服务器配置
    if (process.env.PORT) {
      this.config.server.port = parseInt(process.env.PORT, 10);
    }
    if (process.env.HOST) {
      this.config.server.host = process.env.HOST;
    }
    if (process.env.TRUST_PROXY) {
      this.config.server.trustProxy = process.env.TRUST_PROXY === 'true';
    }

    // 会话配置
    if (process.env.SESSION_TIMEOUT) {
      this.config.session.timeout = parseInt(process.env.SESSION_TIMEOUT, 10);
    }
    if (process.env.SESSION_CHECK_PERIOD) {
      this.config.session.checkPeriod = parseInt(process.env.SESSION_CHECK_PERIOD, 10);
    }
    if (process.env.SESSION_COOKIE_SECURE) {
      this.config.session.cookie.secure = process.env.SESSION_COOKIE_SECURE === 'true';
    }

    // 服务器池配置
    if (process.env.DEFAULT_MAX_CONNECTIONS) {
      this.config.serverPool.defaultMaxConnections = parseInt(process.env.DEFAULT_MAX_CONNECTIONS, 10);
    }
    if (process.env.HEALTH_CHECK_INTERVAL) {
      this.config.serverPool.healthCheckInterval = parseInt(process.env.HEALTH_CHECK_INTERVAL, 10);
    }
    if (process.env.AUTO_ADD_SERVERS) {
      this.config.serverPool.autoAddServers = process.env.AUTO_ADD_SERVERS === 'true';
    }

    // 代理配置
    if (process.env.PROXY_TIMEOUT) {
      this.config.proxy.timeout = parseInt(process.env.PROXY_TIMEOUT, 10);
    }
    if (process.env.PROXY_TIMEOUT) {
      this.config.proxy.proxyTimeout = parseInt(process.env.PROXY_TIMEOUT, 10);
    }
    if (process.env.PROXY_CHANGE_ORIGIN) {
      this.config.proxy.changeOrigin = process.env.PROXY_CHANGE_ORIGIN === 'true';
    }
    if (process.env.PROXY_FOLLOW_REDIRECTS) {
      this.config.proxy.followRedirects = process.env.PROXY_FOLLOW_REDIRECTS === 'true';
    }

    // 日志配置
    if (process.env.LOG_LEVEL) {
      this.config.logging.level = process.env.LOG_LEVEL;
    }
    if (process.env.LOG_FORMAT) {
      this.config.logging.format = process.env.LOG_FORMAT;
    }

    // 监控配置
    if (process.env.ENABLE_METRICS) {
      this.config.monitoring.enableMetrics = process.env.ENABLE_METRICS === 'true';
    }
    if (process.env.METRICS_PORT) {
      this.config.monitoring.metricsPort = parseInt(process.env.METRICS_PORT, 10);
    }
    if (process.env.ENABLE_HEALTH_CHECK) {
      this.config.monitoring.enableHealthCheck = process.env.ENABLE_HEALTH_CHECK === 'true';
    }

    return this;
  }

  /**
   * 从对象加载配置
   * @param {Object} config - 配置对象
   */
  loadFromObject(config) {
    if (!config || typeof config !== 'object') {
      return this;
    }

    // 深度合并配置
    this.deepMerge(this.config, config);
    return this;
  }

  /**
   * 深度合并对象
   * @param {Object} target - 目标对象
   * @param {Object} source - 源对象
   * @returns {Object} 合并后的对象
   */
  deepMerge(target, source) {
    for (const key in source) {
      if (source.hasOwnProperty(key)) {
        if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
          if (!target[key] || typeof target[key] !== 'object') {
            target[key] = {};
          }
          this.deepMerge(target[key], source[key]);
        } else {
          target[key] = source[key];
        }
      }
    }
    return target;
  }

  /**
   * 获取完整配置
   * @returns {Object} 配置对象
   */
  getAll() {
    return JSON.parse(JSON.stringify(this.config)); // 返回深拷贝
  }

  /**
   * 获取特定配置项
   * @param {string} path - 配置路径，如 'server.port'
   * @returns {any} 配置值
   */
  get(path) {
    const parts = path.split('.');
    let value = this.config;

    for (const part of parts) {
      if (value && typeof value === 'object' && part in value) {
        value = value[part];
      } else {
        return undefined;
      }
    }

    return value;
  }

  /**
   * 设置配置项
   * @param {string} path - 配置路径
   * @param {any} value - 配置值
   */
  set(path, value) {
    const parts = path.split('.');
    let current = this.config;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!current[part] || typeof current[part] !== 'object') {
        current[part] = {};
      }
      current = current[part];
    }

    current[parts[parts.length - 1]] = value;
  }

  /**
   * 验证配置
   * @returns {Array} 验证错误列表
   */
  validate() {
    const errors = [];

    // 验证服务器端口
    const port = this.get('server.port');
    if (typeof port !== 'number' || port < 1 || port > 65535) {
      errors.push('server.port must be a number between 1 and 65535');
    }

    // 验证会话超时
    const sessionTimeout = this.get('session.timeout');
    if (typeof sessionTimeout !== 'number' || sessionTimeout <= 0) {
      errors.push('session.timeout must be a positive number');
    }

    // 验证最大连接数
    const maxConnections = this.get('serverPool.defaultMaxConnections');
    if (typeof maxConnections !== 'number' || maxConnections <= 0) {
      errors.push('serverPool.defaultMaxConnections must be a positive number');
    }

    // 验证健康检查间隔
    const healthCheckInterval = this.get('serverPool.healthCheckInterval');
    if (typeof healthCheckInterval !== 'number' || healthCheckInterval <= 0) {
      errors.push('serverPool.healthCheckInterval must be a positive number');
    }

    return errors;
  }

  /**
   * 获取服务器列表配置
   * 从环境变量或默认配置加载
   * @returns {Array} 服务器列表
   */
  getServers() {
    // 尝试从环境变量加载
    if (process.env.SERVERS) {
      try {
        const servers = JSON.parse(process.env.SERVERS);
        if (Array.isArray(servers)) {
          return servers;
        }
      } catch (error) {
        console.error('Failed to parse SERVERS environment variable:', error);
      }
    }

    // 默认服务器列表
    return [
      { id: 'server1', host: 'localhost', port: 8081, maxConnections: 100 },
      { id: 'server2', host: 'localhost', port: 8082, maxConnections: 100 },
      { id: 'server3', host: 'localhost', port: 8083, maxConnections: 100 }
    ];
  }

  /**
   * 获取导出为环境变量的配置
   * @returns {Object} 环境变量配置
   */
  toEnvVars() {
    const envVars = {};

    // 服务器配置
    envVars.PORT = this.config.server.port;
    envVars.HOST = this.config.server.host;
    envVars.TRUST_PROXY = this.config.server.trustProxy;

    // 会话配置
    envVars.SESSION_TIMEOUT = this.config.session.timeout;
    envVars.SESSION_CHECK_PERIOD = this.config.session.checkPeriod;
    envVars.SESSION_COOKIE_SECURE = this.config.session.cookie.secure;

    // 服务器池配置
    envVars.DEFAULT_MAX_CONNECTIONS = this.config.serverPool.defaultMaxConnections;
    envVars.HEALTH_CHECK_INTERVAL = this.config.serverPool.healthCheckInterval;
    envVars.AUTO_ADD_SERVERS = this.config.serverPool.autoAddServers;

    // 代理配置
    envVars.PROXY_TIMEOUT = this.config.proxy.timeout;
    envVars.PROXY_TIMEOUT = this.config.proxy.proxyTimeout;
    envVars.PROXY_CHANGE_ORIGIN = this.config.proxy.changeOrigin;
    envVars.PROXY_FOLLOW_REDIRECTS = this.config.proxy.followRedirects;

    // 日志配置
    envVars.LOG_LEVEL = this.config.logging.level;
    envVars.LOG_FORMAT = this.config.logging.format;

    // 监控配置
    envVars.ENABLE_METRICS = this.config.monitoring.enableMetrics;
    envVars.METRICS_PORT = this.config.monitoring.metricsPort;
    envVars.ENABLE_HEALTH_CHECK = this.config.monitoring.enableHealthCheck;

    return envVars;
  }

  /**
   * 获取配置摘要
   * @returns {Object} 配置摘要
   */
  getSummary() {
    return {
      server: {
        port: this.config.server.port,
        host: this.config.server.host
      },
      session: {
        timeout: this.config.session.timeout,
        checkPeriod: this.config.session.checkPeriod
      },
      serverPool: {
        defaultMaxConnections: this.config.serverPool.defaultMaxConnections,
        healthCheckInterval: this.config.serverPool.healthCheckInterval
      },
      proxy: {
        timeout: this.config.proxy.timeout,
        proxyTimeout: this.config.proxy.proxyTimeout
      },
      logging: {
        level: this.config.logging.level
      },
      monitoring: {
        enableMetrics: this.config.monitoring.enableMetrics,
        enableHealthCheck: this.config.monitoring.enableHealthCheck
      }
    };
  }
}

module.exports = ConfigManager;