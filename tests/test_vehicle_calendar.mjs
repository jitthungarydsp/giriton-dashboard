import assert from 'node:assert/strict';
import test from 'node:test';
import {buildVehicleCalendar, vehicleCalendar} from '../jitt_hub/vehicle-calendar-api.mjs';

test('calendar counts physical cars once and only marks active cars with warehouse coverage as unassigned', () => {
  const fleet = [
    {plate_key:'AAAA001', warehouse:'BUD1', status:'AKTIV'},
    {plate_key:'AAAA002', warehouse:'BUD1', status:'AKTIV'},
    {plate_key:'AAAA003', warehouse:'BUD2', status:'AKTIV'},
    {plate_key:'AAAA004', warehouse:'BUD1', status:'SZERVIZ'},
  ];
  const boxes = [
    {work_date:'2026-12-01', warehouse:'BUD1', plate_key:'AAAA001', box_status:'FOGLALT'},
    {work_date:'2026-12-01', warehouse:'BUD1', plate_key:'AAAA001', box_status:'FOGLALT'},
    {work_date:'2026-12-01', warehouse:'BUD1', plate_key:'AAAA002', box_status:'SZABAD'},
    {work_date:'2026-12-01', warehouse:'BUD1', plate_key:null, box_status:'FOGLALT'},
    {work_date:'2026-12-02', warehouse:'BUD2', plate_key:'AAAA004', box_status:'FOGLALT'},
  ];
  assert.deepEqual(buildVehicleCalendar(boxes,fleet), {
    '2026-12-01':{
      assigned:[{plate:'AAAA001', warehouses:['BUD1']}],
      unassigned:['AAAA002'], missingWarehouses:['BUD2'],
    },
    '2026-12-02':{
      assigned:[{plate:'AAAA004', warehouses:['BUD2']}],
      unassigned:['AAAA003'], missingWarehouses:['BUD1'],
    },
  });
});

test('month query includes the last day and uses current snapshots', async () => {
  const sources = {};
  const read = async (_env, schema, table, filters) => {
    assert.equal(schema,'public');
    sources[table] = filters;
    return [];
  };
  assert.deepEqual(await vehicleCalendar('2026-12',{},read),{});
  assert.equal(sources.vehicle_box_schedule.and,'(work_date.gte.2026-12-01,work_date.lt.2027-01-01)');
  assert.equal(sources.vehicle_box_schedule.is_current,'eq.true');
  assert.equal(sources.vehicle_fleet_registry.is_current,'eq.true');
  assert.equal(sources.vehicle_fleet_registry.status,'eq.AKTIV');
});
