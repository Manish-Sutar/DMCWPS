import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// In development the browser talks to Vite (5173); /api and the Socket.IO websocket are proxied to the backend so cookies stay same-origin.
export default defineConfig({ plugins: [react()], server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:5000', '/socket.io': { target: 'http://127.0.0.1:5000', ws: true } } } });
