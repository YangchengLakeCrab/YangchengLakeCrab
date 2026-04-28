const express = require('express');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const ServerPool = require('./servers/ServerPool');
const SessionManager = require('./sessions/SessionManager');
const ProxyManager = require('./proxy/ProxyManager');
const ConfigManager = require('./utils/ConfigManager');

/**
 * 服务器集群代理应用
 */
class App {
  constructor(config = {}) {
    this.configManager = new ConfigManager();
    this.configManager.loadFromObject(config).loadFromEnv();

    // 验证配置
    const validationErrors = this.configManager.validate();
    if (validationErrors.length > 0) {
      throw new Error(`Configuration validation failed: ${validationErrors.join(', ')}`);
    }

    this.config = this.configManager.getAll();
    this.serverPool = null;
    this.sessionManager = null;
    this.proxyManager = null;
    this.app = null;
    this.server = null;

    this.initialize();
  }

  /**
   * 初始化应用
   */
  initialize() {
    // 创建Express应用
    this.app = express();

    // 中间件配置
    this.configureMiddleware();

    // 初始化组件
    this.initializeComponents();

    // 设置路由
    this.setupRoutes();

    // 设置错误处理
    this.setupErrorHandling();
  }

  /**
   * 配置中间件
   */
  configureMiddleware() {
    // 信任代理
    if (this.config.server.trustProxy) {
      this.app.set('trust proxy', true);
    }

    // 请求日志
    this.app.use(morgan(this.config.logging.format));

    // 解析JSON和URL编码数据
    // this.app.use(express.json());
    // this.app.use(express.urlencoded({ extended: true }));

    // Cookie解析
    this.app.use(cookieParser());

    // CORS支持
    this.app.use((req, res, next) => {
      res.header('Access-Control-Allow-Origin', '*');
      res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
      res.header('Access-Control-Expose-Headers', 'X-Session-Id');

      if (req.method === 'OPTIONS') {
        return res.status(200).end();
      }
      next();
    });
  }

  /**
   * 初始化组件
   */
  initializeComponents() {
    // 初始化服务器池
    this.serverPool = new ServerPool(this.config.serverPool);

    // 添加服务器
    const servers = this.configManager.getServers();
    servers.forEach(serverConfig => {
      try {
        this.serverPool.addServer(serverConfig.id, serverConfig);
        console.log(`Added server: ${serverConfig.id} (${serverConfig.host}:${serverConfig.port})`);
      } catch (error) {
        console.error(`Failed to add server ${serverConfig.id}:`, error.message);
      }
    });

    // 初始化会话管理器
    this.sessionManager = new SessionManager({
      sessionTimeout: this.config.session.timeout,
      checkPeriod: this.config.session.checkPeriod
    });
    this.sessionManager.setServerPool(this.serverPool);

    // 初始化代理管理器
    this.proxyManager = new ProxyManager({
      proxyOptions: this.config.proxy
    });
    this.proxyManager.setSessionManager(this.sessionManager);
  }

  /**
   * 设置路由
   */
  setupRoutes() {
    const middleware = this.proxyManager.getMiddleware();

    // 健康检查
    this.app.use(middleware.healthCheck);

    // 会话API
    this.app.use(middleware.sessionApi);

    // 管理API
    this.setupAdminApi();

    // 默认代理处理
    this.app.all('*', middleware.proxy);
  }

  /**
   * 设置管理API
   */
  setupAdminApi() {
    const router = express.Router();

    // 获取系统状态
    router.get('/api/admin/status', (req, res) => {
      const serverStats = this.serverPool.getStats();
      const sessionStats = this.sessionManager.getStats();
      const proxyStats = this.proxyManager.getStats();

      res.json({
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        serverPool: serverStats,
        sessions: sessionStats,
        proxy: proxyStats,
        config: this.configManager.getSummary()
      });
    });

    // 获取服务器列表
    router.get('/api/admin/servers', (req, res) => {
      const servers = this.serverPool.getAllServerStatus();
      res.json(servers);
    });

    // 添加服务器
    router.post('/api/admin/servers', (req, res) => {
      try {
        const { id, host, port, maxConnections = 100, weight = 1 } = req.body;
        this.serverPool.addServer(id, { host, port, maxConnections, weight });
        res.json({ success: true, message: `Server ${id} added` });
      } catch (error) {
        res.status(400).json({ success: false, error: error.message });
      }
    });

    // 删除服务器
    router.delete('/api/admin/servers/:id', (req, res) => {
      try {
        const { id } = req.params;
        this.serverPool.removeServer(id);
        res.json({ success: true, message: `Server ${id} removed` });
      } catch (error) {
        res.status(400).json({ success: false, error: error.message });
      }
    });

    // 获取会话列表
    router.get('/api/admin/sessions', (req, res) => {
      const sessions = this.sessionManager.getAllSessions();
      res.json(sessions);
    });

    // 清理所有会话
    router.post('/api/admin/sessions/clear', (req, res) => {
      this.sessionManager.clearAllSessions();
      res.json({ success: true, message: 'All sessions cleared' });
    });

    // 更新会话超时
    router.put('/api/admin/session-timeout', (req, res) => {
      try {
        const { timeout } = req.body;
        if (!timeout || timeout <= 0) {
          throw new Error('Timeout must be positive');
        }
        this.sessionManager.setSessionTimeout(timeout);
        res.json({ success: true, message: `Session timeout updated to ${timeout}s` });
      } catch (error) {
        res.status(400).json({ success: false, error: error.message });
      }
    });

    // 清理代理缓存
    router.post('/api/admin/proxy-cache/clear', (req, res) => {
      this.proxyManager.clearProxyCache();
      res.json({ success: true, message: 'Proxy cache cleared' });
    });

    // 获取配置
    router.get('/api/admin/config', (req, res) => {
      res.json(this.configManager.getAll());
    });

    this.app.use(router);
  }

  /**
   * 设置错误处理
   */
  setupErrorHandling() {
    // 404错误处理
    this.app.use((req, res, next) => {
      res.status(404).json({
        error: 'Not Found',
        message: `Route ${req.method} ${req.path} not found`
      });
    });

    // 全局错误处理
    this.app.use((err, req, res, next) => {
      console.error('Unhandled error:', err);

      const statusCode = err.statusCode || 500;
      const errorResponse = {
        error: 'Internal Server Error',
        message: process.env.NODE_ENV === 'production' ? 'An internal server error occurred' : err.message,
        path: req.path,
        timestamp: new Date().toISOString()
      };

      if (process.env.NODE_ENV !== 'production' && err.stack) {
        errorResponse.stack = err.stack;
      }

      res.status(statusCode).json(errorResponse);
    });
  }

  /**
   * 启动应用
   * @returns {Promise} 启动Promise
   */
  start() {
    return new Promise((resolve, reject) => {
      const { port, host } = this.config.server;

      this.server = this.app.listen(port, host, () => {
        console.log(`Server cluster proxy started on ${host}:${port}`);
        console.log(`Session timeout: ${this.config.session.timeout}s`);
        console.log(`Server pool size: ${this.serverPool.getServerCount()}`);
        console.log(`Health check: http://${host}:${port}/health`);
        console.log(`Admin API: http://${host}:${port}/api/admin/status`);

        // 打印服务器列表
        const servers = this.serverPool.getAllServerStatus();
        servers.forEach(server => {
          console.log(`  - ${server.id}: ${server.host}:${server.port} (${server.currentLoad}/${server.maxConnections})`);
        });

        resolve(this.server);
      });

      // Note: this.server is set synchronously by listen()
      // but in tests, the mock might not return the server object immediately
      // So we'll handle errors differently in tests
      if (this.server && this.server.on) {
        this.server.on('error', reject);
      } else {
        // For testing, if server.on is not available, we'll just resolve
        // This handles the case where the mock doesn't provide an 'on' method
      }
    });
  }

  /**
   * 停止应用
   * @returns {Promise} 停止Promise
   */
  stop() {
    return new Promise((resolve, reject) => {
      if (!this.server) {
        return resolve();
      }

      this.server.close((err) => {
        if (err) {
          reject(err);
        } else {
          console.log('Server cluster proxy stopped');
          this.server = null;
          resolve();
        }
      });
    });
  }

  /**
   * 获取应用实例
   * @returns {Object} Express应用实例
   */
  getApp() {
    return this.app;
  }

  /**
   * 获取服务器池实例
   * @returns {ServerPool} 服务器池实例
   */
  getServerPool() {
    return this.serverPool;
  }

  /**
   * 获取会话管理器实例
   * @returns {SessionManager} 会话管理器实例
   */
  getSessionManager() {
    return this.sessionManager;
  }

  /**
   * 获取代理管理器实例
   * @returns {ProxyManager} 代理管理器实例
   */
  getProxyManager() {
    return this.proxyManager;
  }

  /**
   * 获取配置管理器实例
   * @returns {ConfigManager} 配置管理器实例
   */
  getConfigManager() {
    return this.configManager;
  }

  /**
   * 重新加载配置
   * @param {Object} newConfig - 新配置
   */
  reloadConfig(newConfig = {}) {
    console.log('Reloading configuration...');

    // 更新配置
    this.configManager.loadFromObject(newConfig);
    const validationErrors = this.configManager.validate();

    if (validationErrors.length > 0) {
      throw new Error(`Configuration validation failed: ${validationErrors.join(', ')}`);
    }

    this.config = this.configManager.getAll();

    // 更新会话超时
    this.sessionManager.setSessionTimeout(this.config.session.timeout);

    console.log('Configuration reloaded successfully');
  }

  /**
   * 获取应用状态
   * @returns {Object} 应用状态
   */
  getStatus() {
    return {
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      serverPool: this.serverPool ? this.serverPool.getStats() : null,
      sessions: this.sessionManager ? this.sessionManager.getStats() : null,
      proxy: this.proxyManager ? this.proxyManager.getStats() : null,
      config: this.configManager.getSummary()
    };
  }
}

module.exports = App;