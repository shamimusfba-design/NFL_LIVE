/** Stands in for 'firebase/app' when the app is built for the company's own server (npm run build:own). */
import { Link } from './link';

export interface FirebaseApp { name: string; options: unknown; link: Link }
const apps: FirebaseApp[] = [];

export function initializeApp(options: unknown, name = '[DEFAULT]'): FirebaseApp {
  const known = apps.find(a => a.name === name);
  if (known) return known;
  const app = { name, options, link: new Link() };
  apps.push(app);
  return app;
}
export const getApps = () => apps;
export const getApp = (name = '[DEFAULT]') => apps.find(a => a.name === name) || initializeApp({}, name);
