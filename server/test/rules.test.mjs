/** The tests of firestore.rules, unchanged, against this server. */
import './stand-in.mjs';
process.chdir(new URL('../..', import.meta.url).pathname); // it reads firestore.rules from there
await import('../../firestore.test.js');
