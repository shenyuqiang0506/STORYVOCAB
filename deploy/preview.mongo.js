db.createUser({
    user: 'storyvocab',
    pwd: process.env.PREVIEW_MONGO_APP_PASSWORD,
    roles: [{role: 'readWrite', db: db.getName()}],
});
