import {initializeReadings} from './reading/library.mjs';
import {MongoClient} from 'mongodb';

export async function connectDatabase() {
    const uri = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/storyvocab_dev';
    const client = new MongoClient(uri, {serverSelectionTimeoutMS: 3000});
    await client.connect();
    return {client, db: client.db()};
}

export function createIndexes(db) {
    return Promise.all([
        initializeReadings(db),
        db.collection('sessions').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('sessions').createIndex({user_id: 1, mode: 1, expires_at: 1}),
        db.collection('guest_browsers').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('admin_sessions').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('admin_challenges').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('admin_auth_rates').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('users').createIndex({created_at: -1, _id: -1}),
        db.collection('users').createIndex({last_active_ip: 1, created_at: -1, _id: -1}, {
            partialFilterExpression: {last_active_ip: {$type: 'string'}}
        }),
        db.collection('users').createIndex({email: 1}, {
            unique: true, partialFilterExpression: {email: {$type: 'string'}}
        }),
        db.collection('auth_transactions').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('email_auth_rates').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('upstream_rates').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('maimemo_writes').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('maimemo_writes').createIndex({connection: 1}, {unique:true, partialFilterExpression:{active:true}}),
        db.collection('maimemo_writes').createIndex({connection:1,started_at:-1},
            {partialFilterExpression:{'request.action':'advance',state:'done'}}),
        db.collection('daily_quotas').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
        db.collection('daily_quotas').createIndex({usage_day: 1}, {sparse: true}),
        db.collection('story_feedback').createIndex({updated_at: -1, _id: -1}),
        db.collection('story_feedback').createIndex({user_id: 1, generation_id: 1}),
        db.collection('generations').createIndex({user_id: 1, created_at: -1, _id: -1}),
        db.collection('generations').createIndex({user_id: 1, input_words: 1, created_at: -1}),
        db.collection('generations').createIndex({user_id: 1, practice_words: 1, created_at: -1}, {
            partialFilterExpression: {practice_words: {$exists:true}}
        }),
        db.collection('generations').createIndex({created_at: -1}),
        db.collection('generations').createIndex({quota_receipts: 1}, {sparse: true}),
        db.collection('generations').createIndex({user_id: 1, history_version: 1, reading_id: 1}, {
            unique: true, partialFilterExpression: {reading_id: {$type: 'string'}}
        }),
        db.collection('generations').createIndex({request_key: 1}, {
            unique: true, partialFilterExpression: {request_key: {$type: 'string'}}
        }),
        db.collection('generations').createIndex({model: 1}, {partialFilterExpression: {source: 'ai'}}),
        db.collection('practice_sessions').createIndex({user_id: 1, generation_id: 1, checked_at: -1}),
        db.collection('practice_sessions').createIndex({checked_at: -1}),
        db.collection('practice_sessions').createIndex({user_id: 1, checked_at: 1, _id: 1}),
        db.collection('study_snapshots').createIndex({user_id: 1, study_date: 1}, {unique: true}),
        db.collection('invite_codes').createIndex({code_hash: 1}, {unique: true}),
        db.collection('invite_codes').createIndex({expires_at: 1}),
        db.collection('admin_audit_logs').createIndex({created_at: -1}),
        db.collection('cet_training').createIndex({user_id:1, history_version:1, created_at:-1}),
        db.collection('paper_attempts').createIndex({deadline:1}, {partialFilterExpression:{submitted_at:null}}),
        db.collection('paper_attempts').createIndex({user_id:1, history_version:1, paper_id:1, revision:1, run:-1}, {unique:true}),
        db.collection('paper_drills').createIndex({user_id:1, history_version:1, paper_id:1, revision:1, run:-1}, {unique:true}),
        db.collection('paper_word_lists').createIndex({user_id:1,history_version:1,paper_id:1,revision:1},{unique:true}),
        db.collection('exam_papers').createIndex({digest: 1}, {unique: true}),
        db.collection('private_papers').createIndex({user_id:1,history_version:1,digest:1},{unique:true}),
        db.collection('private_papers').createIndex({user_id:1,history_version:1,updated_at:-1,_id:-1}),
        db.collection('exam_papers').createIndex({updated_at: -1, _id: -1}),
        db.collection('exam_papers').createIndex({state: 1, year: -1, published_at: -1, _id: -1}),
        db.collection('password_reset_tokens').createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
    ]);
}
