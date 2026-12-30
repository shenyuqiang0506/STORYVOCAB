package com.storyvocab.storyvocab_flutter

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import java.util.Calendar

class StudyReminder : BroadcastReceiver() {
    companion object {
        private const val CHANNEL = "daily_reading"
        private const val NOTIFY = "com.storyvocab.DAILY"
        private const val ID = 23084

        private fun prefs(context: Context) = context.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)
        private fun minutes(context: Context) = prefs(context).getInt("minutes", -1)
        fun current(context: Context) = minutes(context).takeIf { it >= 0 && allowed(context) }

        fun allowed(context: Context): Boolean {
            val manager = context.getSystemService(NotificationManager::class.java)
            if (Build.VERSION.SDK_INT >= 26) {
                manager.createNotificationChannel(NotificationChannel(CHANNEL, "学习提醒", NotificationManager.IMPORTANCE_DEFAULT))
                if (manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return false
            }
            return Build.VERSION.SDK_INT < 24 || manager.areNotificationsEnabled()
        }

        fun schedule(context: Context, minutes: Int) {
            require(minutes in -1..1439)
            val alarms = context.getSystemService(AlarmManager::class.java)
            val action = PendingIntent.getBroadcast(context, ID,
                Intent(context, StudyReminder::class.java).setAction(NOTIFY),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            if (minutes < 0) {
                alarms.cancel(action)
                context.getSystemService(NotificationManager::class.java).cancel(ID)
            } else {
                val next = Calendar.getInstance().apply {
                    set(Calendar.HOUR_OF_DAY, minutes / 60)
                    set(Calendar.MINUTE, minutes % 60)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                    if (timeInMillis <= System.currentTimeMillis()) add(Calendar.DAY_OF_YEAR, 1)
                }
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.timeInMillis, action)
            }
            prefs(context).edit().putInt("minutes", minutes).apply()
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        val whenToRead = minutes(context)
        if (whenToRead < 0) return
        if (!allowed(context)) {
            schedule(context, -1)
            return
        }
        schedule(context, whenToRead)
        if (intent.action != NOTIFY) return
        val open = PendingIntent.getActivity(context, ID, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_reading)
            .setContentTitle("词境")
            .setContentText("到了阅读时间，继续今天的学习。")
            .setContentIntent(open).setAutoCancel(true).build()
        try {
            context.getSystemService(NotificationManager::class.java).notify(ID, notification)
        } catch (_: SecurityException) {
            schedule(context, -1)
        }
    }
}
