# Backup and recovery

**What to protect:** the MongoDB database (everything except photos) and your Cloudinary account (photos). The ML model files in `ml-service/model` can be rebuilt with `python train_model.py`.

**Atlas:** enable Cloud Backup (or scheduled snapshots) in the cluster settings. Restore from the Atlas "Restore" screen.
**Local MongoDB:**
```bash
mongodump --uri="mongodb://localhost:27017/dmwps" --out=./backup-$(date +%F)      # backup
mongorestore --uri="mongodb://localhost:27017" --drop ./backup-2026-10-12          # restore (replaces data!)
```
After a restore, start the backend: the sweeper completes any notifications that were in flight, and `npm run migrate` is safe to run again. Test a restore on a copy before you need it. Keep backups encrypted and off the server. Rotate `JWT_*` secrets and Gmail/Cloudinary credentials if a backup or `.env` is ever exposed (rotating the JWT secrets signs everyone out).
