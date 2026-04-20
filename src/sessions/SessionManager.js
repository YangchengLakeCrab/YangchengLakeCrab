const NodeCache = require('node-cache');
const { v4: uuidv4 } = require('uuid');

/**
 * 会话管理器
 * 管理用户会话和服务器分配
 */
class SessionManager {
  constructor(config = {}) {
    this.sessionCache = new NodeCache({
      stdTTL: config.sessionTimeout || 3600, // 默认1小时
      checkperiod: config.checkPeriod || 600, // 每10分钟检查一次过期
      useClones: false
    });

    // 会话过期回调
    this.sessionCache.on('expired', (sessionId, session) => {
      this.handleSessionExpired(sessionId, session);
    });

    this.serverPool = null; // 将在初始化时设置
    this.sessionTimeout = config.sessionTimeout || 3600; // 秒
  }

  /**
   * 设置服务器池
   * @param {ServerPool} serverPool - 服务器池实例
   */
  setServerPool(serverPool) {
    this.serverPool = serverPool;
  }

  /**
   * 创建新会话并分配服务器
   * @param {Object} userInfo - 用户信息（可选）
   * @returns {Object} 会话信息
   */
  createSession(userInfo = {}) {
    if (!this.serverPool) {
      throw new Error('Server pool not set');
    }

    // 分配服务器
    const serverInfo = this.serverPool.assignUser();
    if (!serverInfo) {
      throw new Error('No available servers');
    }

    const sessionId = uuidv4();
    const now = Date.now();

    const session = {
      id: sessionId,
      serverId: serverInfo.id,
      serverHost: serverInfo.host,
      serverPort: serverInfo.port,
      userInfo,
      createdAt: now,
      lastActivity: now,
      requestCount: 0
    };

    // 存储会话
    this.sessionCache.set(sessionId, session);

    return {
      sessionId,
      ...session
    };
  }

  /**
   * 获取会话信息
   * @param {string} sessionId - 会话ID
   * @returns {Object|null} 会话信息
   */
  getSession(sessionId) {
    const session = this.sessionCache.get(sessionId);
    if (!session) {
      return null;
    }

    // 更新最后活动时间
    this.updateLastActivity(sessionId);

    return { ...session };
  }

  /**
   * 更新会话最后活动时间
   * @param {string} sessionId - 会话ID
   */
  updateLastActivity(sessionId) {
    const session = this.sessionCache.get(sessionId);
    if (session) {
      session.lastActivity = Date.now();
      session.requestCount = (session.requestCount || 0) + 1;

      // 重新设置TTL
      this.sessionCache.ttl(sessionId, this.sessionTimeout);
      this.sessionCache.set(sessionId, session);
    }
  }

  /**
   * 获取会话的服务器信息
   * @param {string} sessionId - 会话ID
   * @returns {Object|null} 服务器信息
   */
  getSessionServer(sessionId) {
    const session = this.getSession(sessionId);
    if (!session) {
      return null;
    }

    return {
      id: session.serverId,
      host: session.serverHost,
      port: session.serverPort
    };
  }

  /**
   * 手动删除会话（用户登出等）
   * @param {string} sessionId - 会话ID
   */
  deleteSession(sessionId) {
    const session = this.sessionCache.get(sessionId);
    if (session && this.serverPool) {
      // 减少服务器负载
      this.serverPool.decrementServerLoad(session.serverId);
    }

    this.sessionCache.del(sessionId);
  }

  /**
   * 处理会话过期
   * @param {string} sessionId - 会话ID
   * @param {Object} session - 会话数据
   */
  handleSessionExpired(sessionId, session) {
    console.log(`Session ${sessionId} expired after ${this.sessionTimeout} seconds of inactivity`);

    if (session && this.serverPool) {
      // 减少服务器负载
      try {
        this.serverPool.decrementServerLoad(session.serverId);
      } catch (error) {
        console.error(`Error decrementing server load for session ${sessionId}:`, error);
      }
    }
  }

  /**
   * 手动延长会话TTL
   * @param {string} sessionId - 会话ID
   * @param {number} ttl - 新的TTL（秒）
   */
  extendSession(sessionId, ttl = this.sessionTimeout) {
    const session = this.sessionCache.get(sessionId);
    if (session) {
      this.sessionCache.ttl(sessionId, ttl);
      return true;
    }
    return false;
  }

  /**
   * 更新会话用户信息
   * @param {string} sessionId - 会话ID
   * @param {Object} userInfo - 新用户信息
   */
  updateUserInfo(sessionId, userInfo) {
    const session = this.sessionCache.get(sessionId);
    if (session) {
      session.userInfo = { ...session.userInfo, ...userInfo };
      this.sessionCache.set(sessionId, session);
      return true;
    }
    return false;
  }

  /**
   * 获取所有活跃会话
   * @returns {Array} 会话列表
   */
  getAllSessions() {
    const keys = this.sessionCache.keys();
    return keys.map(key => {
      const session = this.sessionCache.get(key);
      return { sessionId: key, ...session };
    });
  }

  /**
   * 获取活跃会话数量
   * @returns {number} 会话数量
   */
  getSessionCount() {
    return this.sessionCache.keys().length;
  }

  /**
   * 清理所有会话
   */
  clearAllSessions() {
    const sessions = this.getAllSessions();

    sessions.forEach(session => {
      if (this.serverPool) {
        try {
          this.serverPool.decrementServerLoad(session.serverId);
        } catch (error) {
          console.error(`Error decrementing server load for session ${session.sessionId}:`, error);
        }
      }
    });

    this.sessionCache.flushAll();
  }

  /**
   * 获取会话统计信息
   * @returns {Object} 统计信息
   */
  getStats() {
    const sessions = this.getAllSessions();
    const now = Date.now();

    const serverSessionCounts = {};
    sessions.forEach(session => {
      const serverId = session.serverId;
      serverSessionCounts[serverId] = (serverSessionCounts[serverId] || 0) + 1;
    });

    const avgAge = sessions.length > 0
      ? sessions.reduce((sum, session) => sum + (now - session.createdAt), 0) / sessions.length / 1000
      : 0;

    const avgInactivity = sessions.length > 0
      ? sessions.reduce((sum, session) => sum + (now - session.lastActivity), 0) / sessions.length / 1000
      : 0;

    return {
      totalSessions: sessions.length,
      serverDistribution: serverSessionCounts,
      averageSessionAge: avgAge.toFixed(2) + 's',
      averageInactivity: avgInactivity.toFixed(2) + 's',
      sessionTimeout: this.sessionTimeout + 's'
    };
  }

  /**
   * 设置会话超时时间
   * @param {number} timeout - 超时时间（秒）
   */
  setSessionTimeout(timeout) {
    if (timeout <= 0) {
      throw new Error('Session timeout must be positive');
    }

    this.sessionTimeout = timeout;

    // 更新现有会话的TTL
    const keys = this.sessionCache.keys();
    keys.forEach(key => {
      this.sessionCache.ttl(key, timeout);
    });
  }
}

module.exports = SessionManager;