"""Durable, retryable refresh of persisted DevTest import calculations."""
from datetime import datetime,timezone
from .settlement_parameters import recalculate_excel_base_rates


def recalculate_parameter_sessions(db,job_id=None):
    query=db.schema('settlement').table('hub_parameter_recalculation').select('id,changes').order('created_at').limit(1)
    if job_id:
        query=query.eq('id',job_id)
    else:
        query=query.or_('session_status.in.(pending,error),and(session_status.eq.running,session_started_at.lt.'+datetime.fromtimestamp(datetime.now(timezone.utc).timestamp()-1800,timezone.utc).isoformat()+')')
    for job in query.execute().data or []:
        claimed=db.schema('settlement').rpc('hub_claim_parameter_recalculation',{'p_id':job['id'],'p_stage':'session'}).execute().data
        if not claimed:continue
        try:
            # Reuse the canonical import recalculator (base, performance and usage fees).
            # All sessions are needed: editing a validity interval may affect past months too.
            recalculate_excel_base_rates(db)
            values={'session_status':'done','session_finished_at':datetime.now(timezone.utc).isoformat(),'session_error':None}
        except Exception as exc:
            values={'session_status':'error','session_error':str(exc)[:1500]}
        db.schema('settlement').table('hub_parameter_recalculation').update(values).eq('id',job['id']).execute()
