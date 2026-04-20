const MinHeap = require('../data-structures/MinHeap');

/**
 * 服务器池管理
 * 使用最小堆实现负载均衡
 */
class ServerPool {
  constructor(config = {}) {
    this.heap = new MinHeap();
    this.serverConfigs = new Map(); // id -> {host, port, weight, ...}
    this.defaultConfig = {
      weight: 1,
      healthCheckInterval: 30000, // 30秒
      maxConnections: 100,
      ...config
    };
  }

  /**
   * 添加服务器到池中
   * @param {string} id - 服务器唯一标识
   * @param {Object} config - 服务器配置
   * @param {string} config.host - 服务器主机
   * @param {number} config.port - 服务器端口
   * @param {number} config.weight - 权重（默认1）
   * @param {number} config.maxConnections - 最大连接数（默认100）
   */
  addServer(id, config) {
    if (!id || !config || !config.host || !config.port) {
      throw new Error('Server id, host, and port are required');
    }

    if (this.serverConfigs.has(id)) {
      throw new Error(`Server with id ${id} already exists`);
    }

    const serverConfig = {
      ...this.defaultConfig,
      ...config,
      id
    };

    this.serverConfigs.set(id, serverConfig);

    // 初始用户数为0
    this.heap.insert({
      id,
      value: 0
    });
  }

  /**
   * 从池中移除服务器
   * @param {string} id - 服务器ID
   */
  removeServer(id) {
    if (!this.serverConfigs.has(id)) {
      throw new Error(`Server with id ${id} not found`);
    }

    this.serverConfigs.delete(id);
    this.heap.remove(id);
  }

  /**
   * 获取负载最低的服务器
   * @returns {Object|null} 服务器配置和当前负载
   */
  getLeastLoadedServer() {
    const minServer = this.heap.peek();
    if (!minServer) {
      return null;
    }

    const config = this.serverConfigs.get(minServer.id);
    return {
      id: minServer.id,
      host: config.host,
      port: config.port,
      currentLoad: minServer.value,
      maxConnections: config.maxConnections,
      canAcceptMore: minServer.value < config.maxConnections
    };
  }

  /**
   * 分配用户到服务器
   * @returns {Object|null} 分配的服务器信息
   */
  assignUser() {
    const serverInfo = this.getLeastLoadedServer();
    if (!serverInfo || !serverInfo.canAcceptMore) {
      return null;
    }

    // 增加服务器负载
    this.incrementServerLoad(serverInfo.id);

    return {
      id: serverInfo.id,
      host: serverInfo.host,
      port: serverInfo.port
    };
  }

  /**
   * 增加服务器负载
   * @param {string} serverId - 服务器ID
   */
  incrementServerLoad(serverId) {
    const server = this.heap.get(serverId);
    if (!server) {
      throw new Error(`Server with id ${serverId} not found`);
    }

    const config = this.serverConfigs.get(serverId);
    if (server.value >= config.maxConnections) {
      throw new Error(`Server ${serverId} has reached maximum connections`);
    }

    this.heap.update(serverId, server.value + 1);
  }

  /**
   * 减少服务器负载
   * @param {string} serverId - 服务器ID
   */
  decrementServerLoad(serverId) {
    const server = this.heap.get(serverId);
    if (!server) {
      throw new Error(`Server with id ${serverId} not found`);
    }

    if (server.value <= 0) {
      console.warn(`Server ${serverId} load is already 0`);
      return;
    }

    this.heap.update(serverId, server.value - 1);
  }

  /**
   * 获取服务器当前负载
   * @param {string} serverId - 服务器ID
   * @returns {number} 当前负载
   */
  getServerLoad(serverId) {
    const server = this.heap.get(serverId);
    return server ? server.value : 0;
  }

  /**
   * 获取服务器配置
   * @param {string} serverId - 服务器ID
   * @returns {Object|null} 服务器配置
   */
  getServerConfig(serverId) {
    return this.serverConfigs.get(serverId) || null;
  }

  /**
   * 获取所有服务器状态
   * @returns {Array} 服务器状态列表
   */
  getAllServerStatus() {
    const allServers = this.heap.getAll();
    return allServers.map(server => {
      const config = this.serverConfigs.get(server.id);
      return {
        id: server.id,
        host: config.host,
        port: config.port,
        currentLoad: server.value,
        maxConnections: config.maxConnections,
        utilization: (server.value / config.maxConnections * 100).toFixed(2) + '%'
      };
    });
  }

  /**
   * 获取池中服务器数量
   * @returns {number} 服务器数量
   */
  getServerCount() {
    return this.serverConfigs.size;
  }

  /**
   * 清空服务器池
   */
  clear() {
    this.heap.clear();
    this.serverConfigs.clear();
  }

  /**
   * 检查是否有可用服务器
   * @returns {boolean} 是否有可用服务器
   */
  hasAvailableServers() {
    const serverInfo = this.getLeastLoadedServer();
    return serverInfo !== null && serverInfo.canAcceptMore;
  }

  /**
   * 获取服务器统计信息
   * @returns {Object} 统计信息
   */
  getStats() {
    const allStatus = this.getAllServerStatus();
    const totalConnections = allStatus.reduce((sum, server) => sum + server.currentLoad, 0);
    const totalCapacity = allStatus.reduce((sum, server) => sum + server.maxConnections, 0);
    const availableServers = allStatus.filter(server => server.currentLoad < server.maxConnections).length;

    return {
      totalServers: allStatus.length,
      totalConnections,
      totalCapacity,
      overallUtilization: totalCapacity > 0 ? (totalConnections / totalCapacity * 100).toFixed(2) + '%' : '0%',
      availableServers,
      servers: allStatus
    };
  }
}

module.exports = ServerPool;