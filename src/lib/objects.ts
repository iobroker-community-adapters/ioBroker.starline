/**
 * Definitions of the objects the adapter creates below `starline.X.<vehicle alias>`.
 *
 * The IDs, names, roles and types are used by existing installations and by the VIS widget.
 * Do not change them without a migration.
 */

/** Definition of one state object */
export interface StateDefinition {
    /** Name of the object; `false` uses the ID as name */
    name: string | false;
    /** common.role */
    role: string;
    /** common.type */
    type: ioBroker.CommonType;
    /** common.read */
    read: boolean;
    /** common.write */
    write: boolean;
}

/** Commands below `<alias>.control.`, the key is the action sent to StarLine */
export const CONTROL_ACTIONS: Readonly<Record<string, StateDefinition>> = {
    valet: { name: 'Режим валет', role: 'command', type: 'boolean', read: false, write: true },
    hijack: { name: 'Режим антиаграбление', role: 'command', type: 'boolean', read: false, write: true },
    update_position: {
        name: 'Обновить местоположение авто',
        role: 'command',
        type: 'boolean',
        read: false,
        write: true,
    },
    shock_bpass: { name: 'Отключение датчика удара', role: 'command', type: 'boolean', read: false, write: true },
    tilt_bpass: { name: 'Отключение датчика наклона', role: 'command', type: 'boolean', read: false, write: true },
    webasto: { name: 'Управление webasto', role: 'command', type: 'boolean', read: false, write: true },
    ign: { name: 'Автозапуск', role: 'command', type: 'boolean', read: false, write: true },
    arm: {
        name: 'Установливаемый статус охраны устройства',
        role: 'command',
        type: 'boolean',
        read: false,
        write: true,
    },
    poke: { name: 'Сигнал', role: 'command', type: 'boolean', read: false, write: true },
    add_sens_bpass: { name: 'Выключение доп. датчика', role: 'command', type: 'boolean', read: false, write: true },
    out: { name: 'Управление доп. каналом', role: 'command', type: 'boolean', read: false, write: true },
    checkballance: { name: 'Запросить балланс', role: 'button', type: 'boolean', read: false, write: true },
    checktemp: { name: 'Запрос температуры', role: 'button', type: 'boolean', read: false, write: true },
};

/**
 * Data states of a vehicle, relative to `<alias>.`, in the order in which they are written.
 * A key with a dot is `<group>.<field>` in the device data of StarLine.
 */
export const STATES: Readonly<Record<string, StateDefinition>> = {
    alias: {
        name: 'Имя устройства заданное пользователем при его добавлении или после эксплуатации',
        role: 'state',
        type: 'string',
        read: true,
        write: false,
    },
    skey: { name: false, role: 'state', type: 'string', read: true, write: false },
    balance: { name: 'Баланс SIM-карты', role: 'state', type: 'number', read: true, write: false },
    battery: {
        name: 'Напряжение АКБ охранно-телематического комплекса ( вольты ) или заряд батареи маяка ( в процентах )',
        role: 'state',
        type: 'number',
        read: true,
        write: false,
    },
    device_id: { name: 'Идентификатор устройства в SLNet', role: 'state', type: 'number', read: true, write: false },
    fw_version: { name: 'Версия ПО устройства', role: 'state', type: 'string', read: true, write: false },
    imei: { name: 'IMEI GSM-модуля устройства', role: 'state', type: 'string', read: true, write: false },
    mayak_temp: { name: 'Температура маяка', role: 'state', type: 'number', read: true, write: false },
    mon_type: { name: 'Тип режима мониторинга', role: 'state', type: 'number', read: true, write: false },
    type: { name: 'Тип устройства', role: 'state', type: 'number', read: true, write: false },
    _controls: { name: false, role: 'state', type: 'string', read: true, write: false },
    reg: { name: 'Уникальный идентификатор устройства', role: 'state', type: 'string', read: true, write: false },
    rpl_channel: { name: 'Идентификатор канала Realplexor', role: 'state', type: 'string', read: true, write: false },
    sn: { name: 'Серийный номер устройства', role: 'state', type: 'string', read: true, write: false },
    ts_activity: {
        name: 'Время последней активности устройства, число секунд прошедших с 01.01.1970 по UTC',
        role: 'state',
        type: 'number',
        read: true,
        write: false,
    },
    shortParking: {
        name: 'Длительность короткой стоянки, мин',
        role: 'state',
        type: 'number',
        read: true,
        write: false,
    },
    longParking: { name: 'Длительность долгой стоянки, мин', role: 'state', type: 'number', read: true, write: false },
    shared_for_me: { name: false, role: 'state', type: 'boolean', read: true, write: false },
    showInsuranceEvents: { name: false, role: 'state', type: 'boolean', read: true, write: false },
    ctemp: { name: 'Температура салона', role: 'state', type: 'number', read: true, write: false },
    etemp: { name: 'Температура двигателя', role: 'state', type: 'number', read: true, write: false },
    gps_lvl: {
        name: 'Уровень приёма GPS сигнала, соответвует числу спутников GPS',
        role: 'state',
        type: 'number',
        read: true,
        write: false,
    },
    gsm_lvl: {
        name: 'Уровень приёма GSM сигнала, соответвует числу спутников GSM',
        role: 'state',
        type: 'number',
        read: true,
        write: false,
    },
    phone: { name: 'Телефонный номер SIM-карты устройства', role: 'state', type: 'string', read: true, write: false },
    status: {
        name: 'Статус соединения с сервером ( 1 - Online, 2 - Offline )',
        role: 'state',
        type: 'number',
        read: true,
        write: false,
    },

    'car_state.add_sens_bpass': {
        name: 'Состояние дополнительного датчика',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_state.alarm': {
        name: 'Статус тревоги охранно-телематического комплекса',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_state.arm': { name: 'Состояние режима охраны', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.door': { name: 'Состояние дверей', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.hbrake': { name: 'Состояние ручного тормоза', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.hijack': {
        name: 'Состояние режима "Антиограбление"',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_state.hood': { name: 'Состояние капота', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.ign': { name: 'Состояние двигателя', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.out': { name: 'Состояние доп. канала', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.pbrake': { name: 'Состояние педали тормоза', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.r_start': {
        name: 'Статус дистанционного запуска',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_state.run': { name: 'Состояние зажигания', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.shock_bpass': {
        name: 'Состояние датчика удара',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_state.tilt_bpass': {
        name: 'Состояние датчика наклона',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_state.trunk': { name: 'Состояние багажника', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.valet': { name: 'Статус сервисного режима', role: 'state', type: 'boolean', read: true, write: false },
    'car_state.webasto': {
        name: 'Состояние предпускового подогревателя',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.add_h': {
        name: 'Состояние тревожного уровня дополнительного датчика',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.add_l': {
        name: 'Состояние предупредительного уровня дополнительного датчика',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.door': { name: 'Состояние зоны дверей', role: 'state', type: 'boolean', read: true, write: false },
    'car_alr_state.hbrake': {
        name: 'Состояние ручного тормоза',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.hijack': {
        name: 'Состояние режима "Антиограбление"',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.hood': { name: 'Состояние зоны капота', role: 'state', type: 'boolean', read: true, write: false },
    'car_alr_state.ign': { name: 'Состояние зажигания', role: 'state', type: 'boolean', read: true, write: false },
    'car_alr_state.pbrake': {
        name: 'Состояние педали тормоза',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.shock_h': {
        name: 'Состояние тревожного уровня датчика удара',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.shock_l': {
        name: 'Состояние предупредительного уровня датчика удара',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.tilt': {
        name: 'Состояние датчика наклона',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },
    'car_alr_state.trunk': {
        name: 'Состояние зоны багажника',
        role: 'state',
        type: 'boolean',
        read: true,
        write: false,
    },

    'services.control': { name: false, role: 'state', type: 'number', read: true, write: true },
    'services.settings': { name: false, role: 'state', type: 'number', read: true, write: true },

    'position.dir': {
        name: 'Данные о направлении движения в градусах ( 0 - Север, 180 - Юг )',
        role: 'state',
        type: 'number',
        read: true,
        write: true,
    },
    'position.s': { name: 'Скорость устройства, км/ч', role: 'state', type: 'number', read: true, write: true },
    'position.sat_qty': {
        name: 'Число принимаемых спутников GPS',
        role: 'state',
        type: 'number',
        read: true,
        write: true,
    },
    'position.ts': {
        name: 'Метка времени фиксации координат, число секунд прошедших с 01.01.1970 по UTC',
        role: 'state',
        type: 'number',
        read: true,
        write: true,
    },
    // filled from position.x of StarLine
    'position.longitude': {
        name: 'Координаты долготы',
        role: 'value.gps.longitude',
        type: 'number',
        read: true,
        write: true,
    },
    // filled from position.y of StarLine
    'position.latitude': {
        name: 'Координаты широты',
        role: 'value.gps.latitude',
        type: 'number',
        read: true,
        write: true,
    },
};
