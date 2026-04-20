#!/usr/bin/env node

const App = require('./App');

/**
 * 服务器集群代理主入口点
 */

// 默认配置
const defaultConfig = {
  server: {
    port: process.env.PORT || 3000,
    host: process.env.HOST || '0.0.0.0',
    trustProxy: process.env.TRUST_PROXY === 'true'
  },
  session: {
    timeout: process.env.SESSION_TIMEOUT ? parseInt(process.env.SESSION_TIMEOUT, 10) : 3600,
    checkPeriod: process.env.SESSION_CHECK_PERIOD ? parseInt(process.env.SESSION_CHECK_PERIOD, 10) : 600,
    cookie: {
      secure: process.env.NODE_ENV === 'production'
    }
  },
  serverPool: {
    defaultMaxConnections: process.env.DEFAULT_MAX_CONNECTIONS ? parseInt(process.env.DEFAULT_MAX_CONNECTIONS, 10) : 100,
    healthCheckInterval: process.env.HEALTH_CHECK_INTERVAL ? parseInt(process.env.HEALTH_CHECK_INTERVAL, 10) : 30000
  },
  proxy: {
    timeout: process.env.PROXY_TIMEOUT ? parseInt(process.env.PROXY_TIMEOUT, 10) : 30000,
    proxyTimeout: process.env.PROXY_TIMEOUT ? parseInt(process.env.PROXY_TIMEOUT, 10) : 30000,
    changeOrigin: process.env.PROXY_CHANGE_ORIGIN !== 'false'
  },
  logging: {
    level: process.env.LOG_LEVEL || 'info',
    format: process.env.LOG_FORMAT || 'combined'
  }
};

// 命令行参数解析
function parseArgs() {
  const args = process.argv.slice(2);
  const config = { ...defaultConfig };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--port' && args[i + 1]) {
      config.server.port = parseInt(args[++i], 10);
    } else if (arg === '--host' && args[i + 1]) {
      config.server.host = args[++i];
    } else if (arg === '--session-timeout' && args[i + 1]) {
      config.session.timeout = parseInt(args[++i], 10);
    } else if (arg === '--max-connections' && args[i + 1]) {
      config.serverPool.defaultMaxConnections = parseInt(args[++i], 10);
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (arg === '--version' || arg === '-v') {
      console.log('Server Cluster Proxy v1.0.0');
      process.exit(0);
    } else if (arg === '--config' && args[i + 1]) {
      try {
        const configFile = require('fs').readFileSync(args[++i], 'utf8');
        const fileConfig = JSON.parse(configFile);
        Object.assign(config, fileConfig);
      } catch (error) {
        console.error(`Failed to load config file: ${error.message}`);
        process.exit(1);
      }
    } else if (arg.startsWith('--')) {
      console.error(`Unknown option: ${arg}`);
      printHelp();
      process.exit(1);
    }
  }

  return config;
}

// 打印帮助信息
function printHelp() {
  console.log(`
Server Cluster Proxy - Load balancing proxy with session management

Usage:
  node src/index.js [options]

Options:
  --port <number>            Server port (default: 3000)
  --host <string>            Server host (default: 0.0.0.0)
  --session-timeout <number> Session timeout in seconds (default: 3600)
  --max-connections <number> Default max connections per server (default: 100)
  --config <file>            Load configuration from JSON file
  --help, -h                 Show this help message
  --version, -v              Show version information

Environment Variables:
  PORT                       Server port
  HOST                       Server host
  SESSION_TIMEOUT            Session timeout in seconds
  DEFAULT_MAX_CONNECTIONS    Default max connections per server
  SERVERS                    JSON array of server configurations
  LOG_LEVEL                  Log level (info, debug, warn, error)
  NODE_ENV                   Environment (production, development)

Example:
  node src/index.js --port 3000 --session-timeout 1800
  PORT=3000 SESSION_TIMEOUT=1800 node src/index.js

Server Configuration (via SERVERS env var or config file):
  [
    {
      "id": "server1",
      "host": "localhost",
      "port": 8081,
      "maxConnections": 100
    },
    {
      "id": "server2",
      "host": "localhost",
      "port": 8082,
      "maxConnections": 100
    }
  ]
`);
}

// 启动应用
async function start() {
  try {
    const config = parseArgs();
    const app = new App(config);

    // 处理进程信号
    setupSignalHandlers(app);

    await app.start();

    // 保持进程运行
    process.stdin.resume();
  } catch (error) {
    console.error('Failed to start application:', error);
    process.exit(1);
  }
}

// 设置信号处理器
function setupSignalHandlers(app) {
  // SIGINT (Ctrl+C)
  process.on('SIGINT', async () => {
    console.log('\nReceived SIGINT, shutting down gracefully...');
    await gracefulShutdown(app);
  });

  // SIGTERM
  process.on('SIGTERM', async () => {
    console.log('\nReceived SIGTERM, shutting down gracefully...');
    await gracefulShutdown(app);
  });

  // 未捕获的异常
  process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
    gracefulShutdown(app).then(() => {
      process.exit(1);
    });
  });

  // 未处理的Promise拒绝
  process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled promise rejection:', reason);
    gracefulShutdown(app).then(() => {
      process.exit(1);
    });
  });
}

// 优雅关闭
async function gracefulShutdown(app) {
  try {
    if (app && typeof app.stop === 'function') {
      await app.stop();
    }
    console.log('Shutdown complete');
    process.exit(0);
  } catch (error) {
    console.error('Error during shutdown:', error);
    process.exit(1);
  }
}

// 如果是直接运行此文件，则启动应用
if (require.main === module) {
  start();
}

// 导出应用类供测试或程序化使用
module.exports = App;