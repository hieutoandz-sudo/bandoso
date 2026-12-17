const { Pool } = require('pg');

const pool = new Pool({
    user: 'postgres',
    host: 'localhost',
    database: 'hust_map',
    password: '123456', // <-- THAY MẬT KHẨU POSTGRES CỦA BẠN VÀO ĐÂY
    port: 5432,
});

module.exports = pool;