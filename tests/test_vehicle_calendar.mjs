import assert from 'node:assert/strict';
import test from 'node:test';
import {buildVehicleCalendar, vehicleCalendar, vehicleCondition} from '../jitt_hub/vehicle-calendar-api.mjs';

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

test('condition lookup matches plate formatting and preserves data when one source fails', async () => {
  const fleet = {warehouse:'BUD2', status:'AKTIV'};
  const configuration = {license_plate:'SOX-195', condition_status:'ok'};
  const read = async (_env, schema, table, filters) => {
    assert.equal(schema,'public');
    if (table === 'pwa_device_condition_reports') {
      assert.equal(filters.serial_number,'in.(SOX195,SOX-195)');
      assert.equal(filters.device_type,'eq.vehicle');
      throw new Error('Unavailable');
    }
    if (table === 'vehicle_fleet_registry') {
      assert.equal(filters.plate_key,'eq.SOX195');
      assert.equal(filters.is_current,'eq.true');
      return [fleet];
    }
    assert.equal(table,'vw_pwa_vehicle_configurations_latest');
    assert.equal(filters.license_plate,'in.(SOX195,SOX-195)');
    return [configuration];
  };
  assert.deepEqual(await vehicleCondition('SOX195',{},read),{fleet,configuration,report:null,partial:true});
});
