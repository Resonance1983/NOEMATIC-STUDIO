import {DatabaseSync} from 'node:sqlite';
const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY, status TEXT NOT NULL)');
db.prepare('INSERT INTO probe VALUES (?,?)').run(1,'ok');
console.log(JSON.stringify({node:process.version,sqlite:db.prepare('SELECT status FROM probe WHERE id=1').get().status}));
db.close();
