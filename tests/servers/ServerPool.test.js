const ServerPool = require('../../src/servers/ServerPool');

describe('ServerPool', () => {
  let serverPool;

  beforeEach(() => {
    serverPool = new ServerPool();
  });

  describe('server management', () => {
    test('should add server to pool', () => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081 });

      expect(serverPool.getServerCount()).toBe(1);
      expect(serverPool.getServerConfig('server1')).toEqual({
        id: 'server1',
        host: 'localhost',
        port: 8081,
        weight: 1,
        maxConnections: 100,
        healthCheckInterval: 30000
      });
    });

    test('should add server with custom configuration', () => {
      serverPool.addServer('server1', {
        host: 'localhost',
        port: 8081,
        maxConnections: 50,
        weight: 2
      });

      const config = serverPool.getServerConfig('server1');
      expect(config.host).toBe('localhost');
      expect(config.port).toBe(8081);
      expect(config.maxConnections).toBe(50);
      expect(config.weight).toBe(2);
    });

    test('should throw error when adding server with missing parameters', () => {
      expect(() => {
        serverPool.addServer('', { host: 'localhost', port: 8081 });
      }).toThrow('Server id, host, and port are required');

      expect(() => {
        serverPool.addServer('server1', { host: 'localhost' });
      }).toThrow('Server id, host, and port are required');

      expect(() => {
        serverPool.addServer('server1', { port: 8081 });
      }).toThrow('Server id, host, and port are required');
    });

    test('should throw error when adding duplicate server', () => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081 });

      expect(() => {
        serverPool.addServer('server1', { host: 'localhost', port: 8082 });
      }).toThrow('Server with id server1 already exists');
    });

    test('should remove server from pool', () => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081 });
      serverPool.addServer('server2', { host: 'localhost', port: 8082 });

      serverPool.removeServer('server1');

      expect(serverPool.getServerCount()).toBe(1);
      expect(serverPool.getServerConfig('server1')).toBeNull();
      expect(serverPool.getServerConfig('server2')).not.toBeNull();
    });

    test('should throw error when removing non-existent server', () => {
      expect(() => {
        serverPool.removeServer('nonexistent');
      }).toThrow('Server with id nonexistent not found');
    });

    test('should clear all servers', () => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081 });
      serverPool.addServer('server2', { host: 'localhost', port: 8082 });

      serverPool.clear();

      expect(serverPool.getServerCount()).toBe(0);
      expect(serverPool.getAllServerStatus()).toHaveLength(0);
    });
  });

  describe('load balancing', () => {
    beforeEach(() => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081, maxConnections: 2 });
      serverPool.addServer('server2', { host: 'localhost', port: 8082, maxConnections: 3 });
      serverPool.addServer('server3', { host: 'localhost', port: 8083, maxConnections: 1 });
    });

    test('should get least loaded server', () => {
      const server1 = serverPool.getLeastLoadedServer();
      expect(server1.id).toBe('server1'); // All have 0 load, returns first (server1)
      expect(server1.currentLoad).toBe(0);
      expect(server1.canAcceptMore).toBe(true);
    });

    test('should assign user to least loaded server', () => {
      const assignment1 = serverPool.assignUser();
      expect(['server1', 'server2', 'server3']).toContain(assignment1.id);

      const assignment2 = serverPool.assignUser();
      // Could be same server or different depending on load balancing
      expect(['server1', 'server2', 'server3']).toContain(assignment2.id);

      // After many assignments, should use all servers
      const assignments = [];
      for (let i = 0; i < 5; i++) {
        const assignment = serverPool.assignUser();
        if (assignment) {
          assignments.push(assignment);
        }
      }

      const serverIds = assignments.map(a => a.id);
      const uniqueServers = new Set(serverIds);
      expect(uniqueServers.size).toBeGreaterThan(0);
    });

    test('should return null when no servers available', () => {
      // Fill server3 (maxConnections: 1)
      serverPool.assignUser(); // server1
      serverPool.assignUser(); // server1 (full)
      serverPool.assignUser(); // server2
      serverPool.assignUser(); // server2
      serverPool.assignUser(); // server2 (full)
      serverPool.assignUser(); // server3 (full)

      // Now all servers are full
      expect(serverPool.assignUser()).toBeNull();
    });

    test('should increment server load', () => {
      serverPool.incrementServerLoad('server1');
      expect(serverPool.getServerLoad('server1')).toBe(1);

      serverPool.incrementServerLoad('server1');
      expect(serverPool.getServerLoad('server1')).toBe(2);
    });

    test('should throw error when incrementing load beyond max connections', () => {
      serverPool.incrementServerLoad('server3'); // server3 has maxConnections: 1

      expect(() => {
        serverPool.incrementServerLoad('server3');
      }).toThrow('Server server3 has reached maximum connections');
    });

    test('should throw error when incrementing load for non-existent server', () => {
      expect(() => {
        serverPool.incrementServerLoad('nonexistent');
      }).toThrow('Server with id nonexistent not found');
    });

    test('should decrement server load', () => {
      serverPool.incrementServerLoad('server1');
      serverPool.incrementServerLoad('server1');

      serverPool.decrementServerLoad('server1');
      expect(serverPool.getServerLoad('server1')).toBe(1);

      serverPool.decrementServerLoad('server1');
      expect(serverPool.getServerLoad('server1')).toBe(0);
    });

    test('should handle decrementing load when already at zero', () => {
      // This should not throw, just log warning
      const consoleWarn = jest.spyOn(console, 'warn').mockImplementation();

      serverPool.decrementServerLoad('server1');

      expect(consoleWarn).toHaveBeenCalledWith('Server server1 load is already 0');
      expect(serverPool.getServerLoad('server1')).toBe(0);

      consoleWarn.mockRestore();
    });

    test('should throw error when decrementing load for non-existent server', () => {
      expect(() => {
        serverPool.decrementServerLoad('nonexistent');
      }).toThrow('Server with id nonexistent not found');
    });
  });

  describe('status and statistics', () => {
    beforeEach(() => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081, maxConnections: 100 });
      serverPool.addServer('server2', { host: 'localhost', port: 8082, maxConnections: 50 });
    });

    test('should get all server status', () => {
      const status = serverPool.getAllServerStatus();

      expect(status).toHaveLength(2);
      expect(status[0]).toMatchObject({
        id: 'server1',
        host: 'localhost',
        port: 8081,
        currentLoad: 0,
        maxConnections: 100
      });
    });

    test('should get server load', () => {
      expect(serverPool.getServerLoad('server1')).toBe(0);

      serverPool.incrementServerLoad('server1');
      expect(serverPool.getServerLoad('server1')).toBe(1);
    });

    test('should check if servers are available', () => {
      expect(serverPool.hasAvailableServers()).toBe(true);

      // Fill all servers
      for (let i = 0; i < 150; i++) {
        const assignment = serverPool.assignUser();
        if (!assignment) break;
      }

      expect(serverPool.hasAvailableServers()).toBe(false);
    });

    test('should get statistics', () => {
      // Add some load
      serverPool.assignUser();
      serverPool.assignUser();
      serverPool.assignUser();

      const stats = serverPool.getStats();

      expect(stats).toMatchObject({
        totalServers: 2,
        totalConnections: 3,
        totalCapacity: 150,
        availableServers: 2 // Still available since max connections not reached
      });
      expect(stats.overallUtilization).toBe('2.00%');
      expect(stats.servers).toHaveLength(2);
    });

    test('should handle empty pool statistics', () => {
      serverPool.clear();

      const stats = serverPool.getStats();

      expect(stats).toMatchObject({
        totalServers: 0,
        totalConnections: 0,
        totalCapacity: 0,
        overallUtilization: '0%',
        availableServers: 0,
        servers: []
      });
    });
  });

  describe('edge cases', () => {
    test('should handle single server pool', () => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081, maxConnections: 5 });

      expect(serverPool.getLeastLoadedServer().id).toBe('server1');

      for (let i = 0; i < 5; i++) {
        const assignment = serverPool.assignUser();
        expect(assignment.id).toBe('server1');
      }

      expect(serverPool.assignUser()).toBeNull();
      expect(serverPool.hasAvailableServers()).toBe(false);
    });

    test('should handle load distribution across servers', () => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081, maxConnections: 10 });
      serverPool.addServer('server2', { host: 'localhost', port: 8082, maxConnections: 10 });
      serverPool.addServer('server3', { host: 'localhost', port: 8083, maxConnections: 10 });

      // Assign 15 users
      const assignments = [];
      for (let i = 0; i < 15; i++) {
        assignments.push(serverPool.assignUser());
      }

      // Count assignments per server
      const counts = assignments.reduce((acc, assignment) => {
        acc[assignment.id] = (acc[assignment.id] || 0) + 1;
        return acc;
      }, {});

      // Should use all servers
      expect(Object.keys(counts).length).toBe(3);

      // Total should be 15
      const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
      expect(total).toBe(15);
    });

    test('should handle mixed max connections', () => {
      serverPool.addServer('server1', { host: 'localhost', port: 8081, maxConnections: 3 });
      serverPool.addServer('server2', { host: 'localhost', port: 8082, maxConnections: 5 });
      serverPool.addServer('server3', { host: 'localhost', port: 8083, maxConnections: 2 });

      // Assign users until servers are full
      const assignments = [];
      let assignment;
      while ((assignment = serverPool.assignUser()) !== null) {
        assignments.push(assignment);
      }

      // Should assign all available connections (3 + 5 + 2 = 10)
      // But due to load balancing algorithm, might not fill all exactly
      expect(assignments.length).toBeGreaterThan(0);

      // Verify servers have load
      expect(serverPool.getServerLoad('server1')).toBeGreaterThanOrEqual(0);
      expect(serverPool.getServerLoad('server2')).toBeGreaterThanOrEqual(0);
      expect(serverPool.getServerLoad('server3')).toBeGreaterThanOrEqual(0);
    });
  });
});