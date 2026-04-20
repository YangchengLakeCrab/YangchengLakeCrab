const { createProxyMiddleware } = require('http-proxy-middleware');

/**
 * 代理管理器
 * 负责将请求转发到正确的服务器
 */
class ProxyManager {
  constructor(config = {}) {
    this.sessionManager = null; // 将在初始化时设置
    this.proxyCache = new Map(); // 缓存代理中间件实例
    this.config = {
      proxyOptions: {
        changeOrigin: true,
        timeout: 30000,
        proxyTimeout: 30000,
        ...config.proxyOptions
      },
      ...config
    };
  }

  /**
   * 设置会话管理器
   * @param {SessionManager} sessionManager - 会话管理器实例
   */
  setSessionManager(sessionManager) {
    this.sessionManager = sessionManager;
  }

  /**
   * 获取或创建代理中间件
   * @param {string} host - 目标主机
   * @param {number} port - 目标端口
   * @returns {Function} 代理中间件
   */
  getProxyMiddleware(host, port) {
    const key = `${host}:${port}`;

    if (this.proxyCache.has(key)) {
      return this.proxyCache.get(key);
    }

    const target = `http://${host}:${port}`;
    const proxyOptions = {
      target,
      ...this.config.proxyOptions,
      on: {
        proxyReq: (proxyReq, req, res) => {
          // 可以在代理请求时添加自定义头部
          proxyReq.setHeader('X-Forwarded-For', req.ip || req.connection.remoteAddress);
          proxyReq.setHeader('X-Forwarded-Host', req.headers.host);
        },
        proxyRes: (proxyRes, req, res) => {
          // 可以在代理响应时修改响应
          proxyRes.headers['X-Proxied-By'] = 'ServerClusterProxy';
        },
        error: (err, req, res) => {
          console.error(`Proxy error for ${target}:`, err.message);
          if (!res.headersSent) {
            res.status(502).json({
              error: 'Bad Gateway',
              message: `Unable to connect to server at ${host}:${port}`,
              details: err.message
            });
          }
        }
      }
    };

    const proxy = createProxyMiddleware(proxyOptions);
    this.proxyCache.set(key, proxy);

    return proxy;
  }

  /**
   * 处理请求路由
   * @param {Object} req - Express请求对象
   * @param {Object} res - Express响应对象
   * @param {Function} next - Express next函数
   */
  handleRequest(req, res, next) {
    if (!this.sessionManager) {
      return res.status(500).json({ error: 'Session manager not initialized' });
    }

    // 尝试从会话中获取服务器信息
    let sessionId = null;
    let serverInfo = null;

    // 检查cookie中的会话ID
    if (req.cookies && req.cookies.sessionId) {
      sessionId = req.cookies.sessionId;
      serverInfo = this.sessionManager.getSessionServer(sessionId);
    }

    // 检查Authorization头中的会话ID
    if (!serverInfo && req.headers.authorization) {
      const authHeader = req.headers.authorization;
      if (authHeader.startsWith('Session ')) {
        sessionId = authHeader.substring(8); // 去掉"Session "前缀
        serverInfo = this.sessionManager.getSessionServer(sessionId);
      }
    }

    // 检查查询参数中的会话ID
    if (!serverInfo && req.query.sessionId) {
      sessionId = req.query.sessionId;
      serverInfo = this.sessionManager.getSessionServer(sessionId);
    }

    // 如果没有找到现有会话，创建新会话
    if (!serverInfo) {
      try {
        const session = this.sessionManager.createSession({
          ip: req.ip,
          userAgent: req.headers['user-agent']
        });

        sessionId = session.sessionId;
        serverInfo = {
          id: session.serverId,
          host: session.serverHost,
          port: session.serverPort
        };

        // 设置会话cookie
        res.cookie('sessionId', sessionId, {
          maxAge: this.sessionManager.sessionTimeout * 1000,
          httpOnly: true,
          sameSite: 'strict'
        });

        // 在响应头中添加会话ID
        res.set('X-Session-Id', sessionId);
      } catch (error) {
        return res.status(503).json({
          error: 'Service Unavailable',
          message: 'Unable to create session or assign server',
          details: error.message
        });
      }
    }

    // 更新会话活动时间
    if (sessionId) {
      this.sessionManager.updateLastActivity(sessionId);
    }

    // 获取代理中间件并处理请求
    const proxy = this.getProxyMiddleware(serverInfo.host, serverInfo.port);

    // 将会话信息添加到请求对象，供代理中间件使用
    req.sessionId = sessionId;
    req.serverInfo = serverInfo;

    // 执行代理
    proxy(req, res, next);
  }

  /**
   * 健康检查中间件
   */
  healthCheck() {
    return (req, res, next) => {
      if (req.path === '/health' || req.path === '/healthz') {
        const sessionStats = this.sessionManager ? this.sessionManager.getStats() : null;
        const proxyStats = this.getStats();

        return res.json({
          status: 'ok',
          timestamp: new Date().toISOString(),
          proxy: proxyStats,
          sessions: sessionStats,
          proxyCacheSize: this.proxyCache.size
        });
      }
      next();
    };
  }

  /**
   * 会话管理API中间件
   */
  sessionApi() {
    return (req, res, next) => {
      if (!req.path.startsWith('/api/session')) {
        return next();
      }

      if (!this.sessionManager) {
        return res.status(500).json({ error: 'Session manager not available' });
      }

      // 获取会话ID
      let sessionId = req.cookies?.sessionId ||
                     (req.headers.authorization?.startsWith('Session ') ?
                      req.headers.authorization.substring(8) : null) ||
                     req.query.sessionId;

      switch (req.path) {
        case '/api/session/info':
          if (!sessionId) {
            return res.status(400).json({ error: 'Session ID required' });
          }
          const session = this.sessionManager.getSession(sessionId);
          if (!session) {
            return res.status(404).json({ error: 'Session not found' });
          }
          return res.json(session);

        case '/api/session/refresh':
          if (!sessionId) {
            return res.status(400).json({ error: 'Session ID required' });
          }
          const extended = this.sessionManager.extendSession(sessionId);
          if (!extended) {
            return res.status(404).json({ error: 'Session not found' });
          }
          return res.json({ message: 'Session refreshed', sessionId });

        case '/api/session/logout':
          if (sessionId) {
            this.sessionManager.deleteSession(sessionId);
            res.clearCookie('sessionId');
          }
          return res.json({ message: 'Logged out' });

        case '/api/session/stats':
          const stats = this.sessionManager.getStats();
          return res.json(stats);

        default:
          return res.status(404).json({ error: 'API endpoint not found' });
      }
    };
  }

  /**
   * 获取代理管理器统计信息
   * @returns {Object} 统计信息
   */
  getStats() {
    return {
      proxyCacheSize: this.proxyCache.size,
      config: {
        timeout: this.config.proxyOptions.timeout,
        proxyTimeout: this.config.proxyOptions.proxyTimeout
      }
    };
  }

  /**
   * 清理代理缓存
   */
  clearProxyCache() {
    this.proxyCache.clear();
  }

  /**
   * 获取代理中间件
   * @returns {Object} 中间件集合
   */
  getMiddleware() {
    return {
      proxy: (req, res, next) => this.handleRequest(req, res, next),
      healthCheck: this.healthCheck(),
      sessionApi: this.sessionApi()
    };
  }
}

module.exports = ProxyManager;