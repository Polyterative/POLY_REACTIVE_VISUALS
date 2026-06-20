import { Server as SocketIoServer, Socket } from 'socket.io';

const osc = require('node-osc') as {
  Server: new (port: number, host: string) => OscServer;
  Client: new (host: string, port: number) => OscClient;
};

type OscMessage = unknown[];

interface OscServer {
  on(event: 'message', listener: (message: OscMessage, remoteInfo: unknown) => void): void;
}

interface OscClient {
  send(...message: string[]): void;
  close(): void;
}

// This file creates a bridge between the OSC server and the web client.
// The CORS config is intentionally localhost-only for development.
const server = new SocketIoServer(8081, {
  cors: {
    origin: 'http://localhost:4200',
    methods: ['GET', 'POST'],
  },
});

const oscServer = new osc.Server(8001, '127.0.0.1');
let oscClient: OscClient | undefined;

server.on('connection', (socket: Socket) => {
  console.log('a user connected: ' + socket.id);

  oscServer.on('message', (message: OscMessage) => {
    socket.emit('message', message);
  });

  oscClient = new osc.Client('127.0.0.1', 8000);
  oscClient.send('/status', socket.id + ' connected');

  socket.on('message', (obj: string) => {
    const toSend = obj.split(' ');
    oscClient?.send(...toSend);
  });

  socket.on('disconnect', () => {
    if (oscClient) {
      console.log(socket.id + ' disconnected, terminating OSC client');
      oscClient.close();
    }
  });
});
