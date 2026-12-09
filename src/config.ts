import fs from 'fs';
import path from 'path';

export interface ConfigFile {
    placeId: string;
    shopName: string;
    shopNickname: string;
    regionId: number;
    country: string;
    regionName: string;
    serverIp?: string;
    gameOptions: GameOptions;
    unix?: UnixOptions;
    notices?: string[];
    sentryDsn?: string;
    ocmCustomCars: OCMCustomCars;
    ocmMainDrawCustomCars: OCMMainDrawCustomCars;
    koshienQualifyingCustomCars: KoshienQualifyingCustomCars;
    koshienRegionFinalsCustomCars: KoshienRegionFinal;
    koshienChampionsCustomCars: KoshienChampionDay;
    setKoshienArea:SetKoshienArea;
    setOCMArea:SetOCMArea;
    bingoNumbers:number[];
    OCMArea_or_KoshienAreaTunePowerAndTuneHandling:OCMArea_or_KoshienAreaTunePowerAndTuneHandling;
}

export interface UnixOptions {
    setuid: number;
    setgid: number;
}

export interface GameOptions {

    // If set to 1, all gift cars (i.e. S2000, S660, etc. will be fully tuned.)
    // If set to 0, they will be left at their default tune (i.e. stock, basic tune, etc.)
    giftCarsFullyTuned: number;
    
    // If set to 1, the scratch game will be enabled and the player 
    // will be allowed to scratch boxes once every day. If this is 
    // set to 0, the scratch sheet will always be unavailable, 
    // however previously recieved items (or items provided by 
    // grantAllScratchRewards) will still be available. If the 
    // value is set to 2, there will be no limits on the number 
    // of times the player can scratch daily.
    scratchEnabled: number;
    
    // If set to 0, the standard scratch sheets (Same as the actual game)
    // will be available in order, e.g. R2, Corolla, and so on. 
    
    // If it is set to 1, random scratch sheets will be generated 
    // (with 1 scratch car, 25 window stickers, and 24 versus markers infinitely.)

    // OPTION 1 IS IN PROGRESS! PLEASE USE OPTION 2 FOR NOW!
    scratchType: number;

    // Amount of full-tunes to grant to newly registered cards
    grantFullTuneTicketToNewUsers: number;

    // Give meter reward every n*100 play
    giveMeterReward: number; //1 is on, 0 is off
    
    // if the new card is not in the User databese
    // set this option to 1 will not create a new card
    // and prevent new card registration
    newCardsBanned: number;//1 is on, 0 is off

    // Save screenshots sent by the game to the 'screenshots' folder
    // 1 is on, 0 is off (default: off)
    saveScreenshot?: number;

    // Gift Special Cars to newly registered cards
    giftCarsTicketToNewUsers: number;

    // Gift Meter for new car 0-41
    grantMeterToNewcar: number;

    // Gift Nameplate for new car 0-246
    grantNameplateToNewcar: number;

    // Gift Custom Color for new car 0-41
    grantCustomcolorTonewCar: number;

    // Gift BGM for new car 0-6
    grantBGMTonewCar: number;

    //Gift Aero full set for new car 0-11
    grantAerofullsetTonewCar: number;

    //Gift Aero for new car 0-3
    grantAeroTonewCar: number;

    //Gift Bonnet for new car 0-8
    grantBonnetTonewCar: number;

    //Gift Wing for new car 0-8
    grantWingTonewCar: number;

    //Gift Wheel for new car 0-51
    grantWheelTonewCar: number;

    //Gift Mirror for new car 0-2
    grantMirrorTonewCar: number;

    //Gift Neon for new car 0-10
    grantNeonTonewCar: number;

    //Gift Trunk for new car 0.1
    grantTrunkTonewCar: number;

    //Gift Number plate for new car 0-4
    grantNumberplateTonewCar: number;

    //Gift GT Wing for new car 0-1
    grantGTWingTonewCar: number;

    //Gift Aura VS for new car 0-30
    grantAuraVSTonewCar: number;

    //Gift Windows Decoration for new car 0-60
    grantWindowsDecorationTonewCar: number;

    //Gift Rival Marker for new car 0-80
    grantRivalMarkerTonewCar: number;

    //Gift Stamp for new car 0-168
    grantStampTonewCar: number;

    //Gift Custom Frame for new car
    grantCustomframTonewCar: number;
}

export class Config {
    private static cfg: ConfigFile;

    static load() {
        console.log('Loading config file...');
        const configPath = [
            path.resolve(process.cwd(), 'config.json'),
            path.resolve(__dirname, '../../config.json'),
            path.resolve(__dirname, '../config.json')
        ].find((candidate) => fs.existsSync(candidate));

        if (!configPath) {
            throw new Error('Could not find config.json in the project root.');
        }

        let cfg = fs.readFileSync(configPath, 'utf-8');
        let json = JSON.parse(cfg);
        this.cfg = json as ConfigFile;
    }

    static getConfig(): ConfigFile {
        if (!this.cfg)
            this.load();
        
        return this.cfg;
    }
}

export interface OCMCustomCars{

    // OCM Qualifier Cars
    carId: number, 
	name: string,
	regionId: number, 
	manufacturer: number, 
	model: number, 
	visualModel: number, 
	defaultColor: number,
	customColor: number,
	wheel: number,
	wheelColor: number,
	aero: number,
	bonnet: number,
	wing: number,
	mirror: number,
	neon: number,
	trunk: number,
	plate: number,
	plateColor: number,
	plateNumber: number,
	rivalMarker: number,
	aura: number,
	windowSticker: boolean,
	windowStickerString: string,
	windowStickerFont: number,
    windowDecoration: number,
	title: string,
	level: number
	lastPlayedAt: number,
	country: string,
    shopName: string,
    customFrame: number,
}

export interface OCMMainDrawCustomCars{

    // OCM Qualifier Cars
    carId: number, 
	name: string,
	regionId: number, 
	manufacturer: number, 
	model: number, 
	visualModel: number, 
	defaultColor: number,
	customColor: number,
	wheel: number,
	wheelColor: number,
	aero: number,
	bonnet: number,
	wing: number,
	mirror: number,
	neon: number,
	trunk: number,
	plate: number,
	plateColor: number,
	plateNumber: number,
	rivalMarker: number,
	aura: number,
	windowSticker: boolean,
	windowStickerString: string,
	windowStickerFont: number,
    windowDecoration: number,
	title: string,
	level: number
	lastPlayedAt: number,
	country: string,
    shopName: string,
    customFrame: number,
}

export interface SetKoshienArea{

    ghostTrailId: number,
    // ghostTrailId set Default to 1

    areaVal: number;
	rampVal: number;
	pathVal: number;

    /*
-----------------------------------------------------
    C1 Outbound Area
    koshienId = 1
    areaVal = 0
	rampVal = 2
    pathVal = 6
-----------------------------------------------------
    Osaka Area
    koshienId = 2
    areaVal = 9
	rampVal = 26
    pathVal = 53
-----------------------------------------------------
    Fukuoka
    koshienId = 3

    areaVal = 11
	rampVal = 31
    pathVal = 60
-----------------------------------------------------
    Nagoya
    koshienId = 4

    areaVal = 8
	rampVal = 25
    pathVal = 49
-----------------------------------------------------

    In addition, check in src/modules/ghost/ghost_util/ghost_koshien_area.ts
    
    */
}

export interface SetOCMArea{

    ghostTrailId: number,
    // ghostTrailId set Default to 1

    areaVal: number;
	rampVal: number;
    pathVal: number;

    /*
-----------------------------------------------------

    In addition, check in src\util\ghost\ghost_ocm_area.ts
    */  
}

export interface KoshienQualifyingCustomCars{

    // Koshien Qualifier Cars
    carId: number, 
	name: string,
	regionId: number, 
	manufacturer: number, 
	model: number, 
	visualModel: number, 
	defaultColor: number,
	customColor: number,
	wheel: number,
	wheelColor: number,
	aero: number,
	bonnet: number,
	wing: number,
	mirror: number,
	neon: number,
	trunk: number,
	plate: number,
	plateColor: number,
	plateNumber: number,
	rivalMarker: number,
	aura: number,
	windowSticker: boolean,
	windowStickerString: string,
	windowStickerFont: number,
    windowDecoration: number,
	title: string,
	level: number
	lastPlayedAt: number,
	country: string,
    shopName: string,
    customFrame: number,
}

export interface KoshienRegionFinal{

    // Koshien Regional Finals
    carId: number, 
	name: string,
	regionId: number, 
	manufacturer: number, 
	model: number, 
	visualModel: number, 
	defaultColor: number,
	customColor: number,
	wheel: number,
	wheelColor: number,
	aero: number,
	bonnet: number,
	wing: number,
	mirror: number,
	neon: number,
	trunk: number,
	plate: number,
	plateColor: number,
	plateNumber: number,
	rivalMarker: number,
	aura: number,
	windowSticker: boolean,
	windowStickerString: string,
	windowStickerFont: number,
    windowDecoration: number,
	title: string,
	level: number
	lastPlayedAt: number,
	country: string,
    shopName: string,
    customFrame: number,

}

export interface KoshienChampionDay{
    // Koshien Champion Day
    carId: number, 
	name: string,
	regionId: number, 
	manufacturer: number, 
	model: number, 
	visualModel: number, 
	defaultColor: number,
	customColor: number,
	wheel: number,
	wheelColor: number,
	aero: number,
	bonnet: number,
	wing: number,
	mirror: number,
	neon: number,
	trunk: number,
	plate: number,
	plateColor: number,
	plateNumber: number,
	rivalMarker: number,
	aura: number,
	windowSticker: boolean,
	windowStickerString: string,
	windowStickerFont: number,
    windowDecoration: number,
	title: string,
	level: number
	lastPlayedAt: number,
	country: string,
    shopName: string,
    customFrame: number,
}

export interface OCMArea_or_KoshienAreaTunePowerAndTuneHandling{
    tunePower: number,
	tuneHandling: number,


    /*
-----------------------------------------------------
    C1 Area
    tunePower: 16,
	tuneHandling: 18,
-----------------------------------------------------
    */
}