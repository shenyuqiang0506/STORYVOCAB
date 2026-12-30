package com.storyvocab.storyvocab_flutter

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

class StudyWidget : AppWidgetProvider() {
    companion object {
        const val IMPORT = "com.storyvocab.IMPORT"
        const val OFFLINE = "com.storyvocab.OFFLINE"
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val views = RemoteViews(context.packageName, R.layout.study_widget)
        for ((id, action) in listOf(R.id.offline to OFFLINE, R.id.quick_import to IMPORT)) {
            val intent = Intent(context, MainActivity::class.java).setAction(action)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            views.setOnClickPendingIntent(id, PendingIntent.getActivity(context, id, intent,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        }
        manager.updateAppWidget(ids, views)
    }
}
