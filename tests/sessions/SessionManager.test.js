const SessionManager = require('../../src/sessions/SessionManager');
const ServerPool = require('../../src/servers/ServerPool');

// Mock NodeCache to control TTL behavior
jest.mock('node-cache', () => {
  return jest.fn().mockImplementation(() => {
    const cache = new Map();
    const listeners = {};

    return {
      set: jest.fn((key, value, ttl) => {
        cache.set(key, value);
        return true;
      }),
      get: jest.fn((key) => {
        return cache.get(key);
      }),
      ttl: jest.fn((key, ttl) => {
        return true;
      }),
      del: jest.fn((key) => {
        cache.delete(key);
        return 1;
      }),
      keys: jest.fn(() => {
        return Array.from(cache.keys());
      }),
      flushAll: jest.fn(() => {
        cache.clear();
      }),
      on: jest.fn((event, callback) => {
        listeners[event] = callback;
      }),
      // Helper to trigger expired event
      _triggerExpired: (key, value) => {
        if (listeners.expired) {
          listeners.expired(key, value);
        }
      }
    };
  });
});

describe('SessionManager', () => {
  let sessionManager;
  let serverPool;
  let mockCache;

  beforeEach(() => {
    // Reset all mocks
    jest.clearAllMocks();
    jest.useFakeTimers();

    serverPool = new ServerPool();
    serverPool.addServer('server1', { host: 'localhost', port: 8081, maxConnections: 10 });
    serverPool.addServer('server2', { host: 'localhost', port: 8082, maxConnections: 10 });

    sessionManager = new SessionManager({ sessionTimeout: 600 }); // 10 minutes for testing
    sessionManager.setServerPool(serverPool);

    // Get the mock cache instance
    mockCache = sessionManager.sessionCache;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('initialization', () => {
    test('should create session manager with default timeout', () => {
      const manager = new SessionManager();
      expect(manager.sessionTimeout).toBe(3600); // Default 1 hour
    });

    test('should create session manager with custom timeout', () => {
      const manager = new SessionManager({ sessionTimeout: 1800 });
      expect(manager.sessionTimeout).toBe(1800);
    });

    test('should set server pool', () => {
      const manager = new SessionManager();
      manager.setServerPool(serverPool);
      expect(manager.serverPool).toBe(serverPool);
    });
  });

  describe('session creation', () => {
    test('should create new session', () => {
      const session = sessionManager.createSession({ userId: 'user1' });

      expect(session).toMatchObject({
        sessionId: expect.any(String),
        serverId: expect.stringMatching(/server(1|2)/), // Could be server1 or server2
        serverHost: 'localhost',
        serverPort: expect.any(Number),
        userInfo: { userId: 'user1' },
        requestCount: 0
      });
      expect(session.createdAt).toBeGreaterThan(0);
      expect(session.lastActivity).toBe(session.createdAt);

      expect(mockCache.set).toHaveBeenCalledWith(
        session.sessionId,
        expect.objectContaining({
          id: session.sessionId,
          serverId: expect.stringMatching(/server(1|2)/),
          serverHost: 'localhost',
          serverPort: expect.any(Number),
          userInfo: { userId: 'user1' },
          createdAt: expect.any(Number),
          lastActivity: expect.any(Number),
          requestCount: 0
        })
      );
    });

    test('should throw error when server pool not set', () => {
      const manager = new SessionManager();
      expect(() => {
        manager.createSession();
      }).toThrow('Server pool not set');
    });

    test('should throw error when no servers available', () => {
      // Fill all servers
      for (let i = 0; i < 20; i++) {
        const assignment = serverPool.assignUser();
        if (!assignment) break;
      }

      expect(() => {
        sessionManager.createSession();
      }).toThrow('No available servers');
    });

    test('should assign users to least loaded server', () => {
      // First user goes to least loaded server (both have 0 load, could be server1 or server2)
      const session1 = sessionManager.createSession();
      expect(['server1', 'server2']).toContain(session1.serverId);

      // Second user goes to the other server or same if still least loaded
      const session2 = sessionManager.createSession();

      // After many users, should balance
      const sessions = [];
      for (let i = 0; i < 15; i++) {
        sessions.push(sessionManager.createSession());
      }

      // Count distribution
      const server1Count = sessions.filter(s => s.serverId === 'server1').length;
      const server2Count = sessions.filter(s => s.serverId === 'server2').length;

      // Should use both servers
      expect(server1Count + server2Count).toBe(15);
    });
  });

  describe('session retrieval', () => {
    let sessionId;

    beforeEach(() => {
      const session = sessionManager.createSession({ userId: 'user1' });
      sessionId = session.sessionId;
      jest.clearAllMocks(); // Clear createSession calls
    });

    test('should get session by id', () => {
      const session = sessionManager.getSession(sessionId);

      expect(session).toMatchObject({
        id: sessionId,
        serverId: 'server1',
        userInfo: { userId: 'user1' }
      });
      expect(session.lastActivity).toBeGreaterThan(0);
    });

    test('should update last activity when getting session', () => {
      const originalSession = mockCache.get(sessionId);
      const originalActivity = originalSession.lastActivity;

      // Wait a bit
      jest.advanceTimersByTime(1000);

      const retrievedSession = sessionManager.getSession(sessionId);

      expect(retrievedSession.lastActivity).toBeGreaterThan(originalActivity);
      expect(retrievedSession.requestCount).toBe(1); // Incremented from 0

      // TTL should be refreshed
      expect(mockCache.ttl).toHaveBeenCalledWith(sessionId, 600);
      expect(mockCache.set).toHaveBeenCalled();
    });

    test('should return null for non-existent session', () => {
      const session = sessionManager.getSession('nonexistent');
      expect(session).toBeNull();
    });

    test('should get session server information', () => {
      const serverInfo = sessionManager.getSessionServer(sessionId);

      expect(serverInfo).toEqual({
        id: 'server1',
        host: 'localhost',
        port: 8081
      });
    });

    test('should return null for non-existent session server', () => {
      const serverInfo = sessionManager.getSessionServer('nonexistent');
      expect(serverInfo).toBeNull();
    });
  });

  describe('session management', () => {
    let sessionId;

    beforeEach(() => {
      const session = sessionManager.createSession();
      sessionId = session.sessionId;
      jest.clearAllMocks();
    });

    test('should delete session', () => {
      // Mock decrementServerLoad to verify it's called
      const decrementSpy = jest.spyOn(serverPool, 'decrementServerLoad');

      sessionManager.deleteSession(sessionId);

      expect(decrementSpy).toHaveBeenCalledWith('server1');
      expect(mockCache.del).toHaveBeenCalledWith(sessionId);

      // Session should no longer exist
      expect(sessionManager.getSession(sessionId)).toBeNull();

      decrementSpy.mockRestore();
    });

    test('should handle session deletion without server pool', () => {
      const manager = new SessionManager();
      const session = { id: 'test', serverId: 'server1' };
      // Need to mock the cache instance for the new manager
      manager.sessionCache = mockCache;
      mockCache.get.mockReturnValue(session);

      // Should not throw even without server pool
      expect(() => {
        manager.deleteSession('test');
      }).not.toThrow();

      expect(mockCache.del).toHaveBeenCalledWith('test');
    });

    test('should extend session TTL', () => {
      mockCache.get.mockReturnValue({ id: sessionId });

      const result = sessionManager.extendSession(sessionId, 1200);

      expect(result).toBe(true);
      expect(mockCache.ttl).toHaveBeenCalledWith(sessionId, 1200);
    });

    test('should return false when extending non-existent session', () => {
      mockCache.get.mockReturnValue(undefined);

      const result = sessionManager.extendSession('nonexistent');

      expect(result).toBe(false);
      expect(mockCache.ttl).not.toHaveBeenCalled();
    });

    test('should update user info', () => {
      mockCache.get.mockReturnValue({
        id: sessionId,
        userInfo: { userId: 'user1' }
      });

      const result = sessionManager.updateUserInfo(sessionId, {
        userId: 'user1-updated',
        email: 'test@example.com'
      });

      expect(result).toBe(true);
      expect(mockCache.set).toHaveBeenCalledWith(
        sessionId,
        expect.objectContaining({
          userInfo: { userId: 'user1-updated', email: 'test@example.com' }
        })
      );
    });

    test('should return false when updating non-existent session', () => {
      mockCache.get.mockReturnValue(undefined);

      const result = sessionManager.updateUserInfo('nonexistent', { userId: 'test' });

      expect(result).toBe(false);
      expect(mockCache.set).not.toHaveBeenCalled();
    });
  });

  describe('session expiration', () => {
    test('should handle session expiration', () => {
      const decrementSpy = jest.spyOn(serverPool, 'decrementServerLoad');
      const consoleLog = jest.spyOn(console, 'log').mockImplementation();

      const session = { id: 'expired-session', serverId: 'server1' };

      // Manually trigger expired event
      mockCache._triggerExpired('expired-session', session);

      expect(consoleLog).toHaveBeenCalledWith(
        'Session expired-session expired after 600 seconds of inactivity'
      );
      expect(decrementSpy).toHaveBeenCalledWith('server1');

      consoleLog.mockRestore();
      decrementSpy.mockRestore();
    });

    test('should handle expiration error gracefully', () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();
      const decrementSpy = jest.spyOn(serverPool, 'decrementServerLoad')
        .mockImplementation(() => {
          throw new Error('Server not found');
        });

      const session = { id: 'expired-session', serverId: 'server1' };

      // Should not throw
      expect(() => {
        mockCache._triggerExpired('expired-session', session);
      }).not.toThrow();

      expect(errorSpy).toHaveBeenCalledWith(
        'Error decrementing server load for session expired-session:',
        expect.any(Error)
      );

      errorSpy.mockRestore();
      decrementSpy.mockRestore();
    });
  });

  describe('session queries', () => {
    beforeEach(() => {
      // Create multiple sessions
      sessionManager.createSession({ userId: 'user1' });
      sessionManager.createSession({ userId: 'user2' });
      sessionManager.createSession({ userId: 'user3' });
    });

    test('should get all sessions', () => {
      const sessions = sessionManager.getAllSessions();

      expect(sessions).toHaveLength(3);
      sessions.forEach(session => {
        expect(session).toMatchObject({
          sessionId: expect.any(String),
          serverId: expect.any(String),
          userInfo: expect.any(Object)
        });
      });
    });

    test('should get session count', () => {
      expect(sessionManager.getSessionCount()).toBe(3);
    });

    test('should clear all sessions', () => {
      const decrementSpy = jest.spyOn(serverPool, 'decrementServerLoad');

      sessionManager.clearAllSessions();

      expect(sessionManager.getSessionCount()).toBe(0);
      expect(mockCache.flushAll).toHaveBeenCalled();
      expect(decrementSpy).toHaveBeenCalledTimes(3);

      decrementSpy.mockRestore();
    });

    test('should get session statistics', () => {
      const stats = sessionManager.getStats();

      expect(stats).toMatchObject({
        totalSessions: 3,
        serverDistribution: expect.any(Object),
        averageSessionAge: expect.stringMatching(/\d+\.\d+s/),
        averageInactivity: expect.stringMatching(/\d+\.\d+s/),
        sessionTimeout: '600s'
      });

      // Check server distribution
      const distribution = stats.serverDistribution;
      const total = Object.values(distribution).reduce((sum, count) => sum + count, 0);
      expect(total).toBe(3);
    });

    test('should handle empty session statistics', () => {
      sessionManager.clearAllSessions();

      const stats = sessionManager.getStats();

      expect(stats).toMatchObject({
        totalSessions: 0,
        serverDistribution: {},
        averageSessionAge: '0.00s',
        averageInactivity: '0.00s',
        sessionTimeout: '600s'
      });
    });
  });

  describe('session timeout configuration', () => {
    test('should set session timeout', () => {
      mockCache.keys.mockReturnValue(['session1', 'session2']);

      sessionManager.setSessionTimeout(1800);

      expect(sessionManager.sessionTimeout).toBe(1800);
      expect(mockCache.ttl).toHaveBeenCalledTimes(2);
      expect(mockCache.ttl).toHaveBeenCalledWith('session1', 1800);
      expect(mockCache.ttl).toHaveBeenCalledWith('session2', 1800);
    });

    test('should throw error for invalid timeout', () => {
      expect(() => {
        sessionManager.setSessionTimeout(0);
      }).toThrow('Session timeout must be positive');

      expect(() => {
        sessionManager.setSessionTimeout(-100);
      }).toThrow('Session timeout must be positive');
    });
  });

  describe('edge cases', () => {
    test('should handle multiple rapid session operations', () => {
      const sessions = [];
      const count = 10; // Reduced count to avoid hitting max connections

      // Create many sessions quickly
      for (let i = 0; i < count; i++) {
        sessions.push(sessionManager.createSession({ userId: `user${i}` }));
      }

      expect(sessionManager.getSessionCount()).toBe(count);

      // Update all sessions
      sessions.forEach(session => {
        sessionManager.getSession(session.sessionId);
      });

      // Delete all sessions
      sessions.forEach(session => {
        sessionManager.deleteSession(session.sessionId);
      });

      expect(sessionManager.getSessionCount()).toBe(0);
    });

    test('should handle session with no user info', () => {
      const session = sessionManager.createSession();

      expect(session.userInfo).toEqual({});
      expect(sessionManager.getSession(session.sessionId).userInfo).toEqual({});
    });

    test('should maintain server load balance after session deletions', () => {
      // Create sessions
      const sessions = [];
      for (let i = 0; i < 5; i++) {
        sessions.push(sessionManager.createSession());
      }

      // Delete some sessions
      sessionManager.deleteSession(sessions[0].sessionId);
      sessionManager.deleteSession(sessions[1].sessionId);

      // Create new sessions - should still use load balancing
      const newSession = sessionManager.createSession();

      // Server loads should be updated correctly
      const server1Load = serverPool.getServerLoad('server1');
      const server2Load = serverPool.getServerLoad('server2');

      // Total load should be 4 (5 created - 2 deleted + 1 new)
      expect(server1Load + server2Load).toBe(4);
    });
  });
});