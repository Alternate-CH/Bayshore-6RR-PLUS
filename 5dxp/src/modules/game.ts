import { Application } from "express";
import { Module } from "../module";
import { prisma } from "..";
import { Config } from "../config";

// Import Proto
import * as wm from "../wmmt/wm5.proto";

// Import Util
import * as common from "./util/common";
import * as meter_reward from "./games/meter_reward";
import * as story from "./games/story";
import * as time_attack from "./games/time_attack";
import * as versus from "./games/versus";


export default class GameModule extends Module {
    register(app: Application): void {

		// Saving the game result on mileage screen
		app.post('/method/save_game_result', async (req, res) => {

			// Get the request body for the save game result request
			let body = wm.wm5.protobuf.SaveGameResultRequest.decode(req.body);

			// Get the user's car
			let car = await prisma.car.findFirst({
				where: {
					carId: body.carId
				},
				include:{
					gtWing: true,
					lastPlayedPlace: true
				}
			});

			// Determine ghost battle mode flags from request data
			let ghostModePlay      = false;
			let updateNewTrail     = false;
			let competitionModePlay = false;
			let crownModePlay      = false;
			let expeditionModePlay = false;

			// Ghost battle mode is active if rgResult is present
			if (body.gameMode === wm.wm5.protobuf.GameMode.MODE_GHOST_BATTLE && body.rgResult)
			{
				ghostModePlay  = true;
				updateNewTrail = true;

				let date = Math.floor(new Date().getTime() / 1000);

				// Check if an OCM event is currently active
				let ocmEvent = await prisma.oCMEvent.findFirst({
					where: {
						qualifyingPeriodStartAt: { lte: date },
						competitionEndAt:        { gte: date },
					}
				});

				// FIX #1: an OCM event being "active" on the calendar does NOT mean
				// this particular race was an OCM race - the player could still be
				// doing a normal or Crown ghost battle while an OCM event happens
				// to be running. The old code used
				// `if (ocmEvent) { competitionModePlay = true } else { ...crown check... }`,
				// which meant the crown check was skipped entirely for the whole
				// duration of any OCM event, silently turning every Crown battle
				// into a "Normal Ghost Battle" while OCM was live.
				//
				// The real signal for "was this an OCM race" is the selection
				// method the client sent (GHOST_COMPETITION), not just "is an OCM
				// event active somewhere on the calendar". Fall back to the
				// OCM-active check only if selectionMethod isn't available.
				let selectionMethod = body.rgResult.selectionMethod;
				if (selectionMethod === wm.wm5.protobuf.GhostSelectionMethod.GHOST_COMPETITION ||
					(selectionMethod === undefined && ocmEvent)) {
					// OCM Battle mode - this race was actually an OCM competition race
					competitionModePlay = true;
				} else if (selectionMethod === wm.wm5.protobuf.GhostSelectionMethod.GHOST_EXPEDITION) {
					// VSORG (Ghost Expedition) battle. See ghost_expedition.ts for the
					// info/targets/result endpoints - this is where the actual score
					// increment happens, since save_game_result is the only request
					// that carries the win/lose result for this race.
					expeditionModePlay = true;

					let activeExpedition = await prisma.ghostExpeditionEvent.findFirst({
						where: {
							startAt: { lte: date },
							endAt:   { gte: date },
						},
						orderBy: { ghostExpeditionId: 'desc' },
					});

					if (activeExpedition && car) {
						let rgResultValue = body.rgResult.result;
						let isWin = (rgResultValue !== undefined && rgResultValue !== null && rgResultValue > 0);
						console.log(`[VSORG] Expedition battle finished for car ${car.carId} (expedition ${activeExpedition.ghostExpeditionId}). rgResult.result=${rgResultValue} isWin=${isWin}`);

						// Best-effort scoring, NOT verified against a live client
						// capture (see ghost_expedition.ts header): +100 score per
						// win, reset consecutiveLosses; +1 consecutiveLosses per
						// loss, no score change. localScore mirrors the same delta
						// as a running total for the current session.
						const WIN_SCORE = 100;

						try {
							await prisma.ghostExpeditionParticipant.upsert({
								where: {
									ghostExpeditionId_carId: {
										ghostExpeditionId: activeExpedition.ghostExpeditionId,
										carId: car.carId,
									}
								},
								update: isWin ? {
									score:             { increment: WIN_SCORE },
									localScore:        { increment: WIN_SCORE },
									sugorokuPoint:     { increment: WIN_SCORE },
									consecutiveLosses: 0,
									updatedAt:         date,
								} : {
									consecutiveLosses: { increment: 1 },
									updatedAt:         date,
								},
								create: isWin ? {
									ghostExpeditionId: activeExpedition.ghostExpeditionId,
									carId:             car.carId,
									score:             WIN_SCORE,
									localScore:        WIN_SCORE,
									sugorokuPoint:     WIN_SCORE,
									consecutiveLosses: 0,
									updatedAt:         date,
								} : {
									ghostExpeditionId: activeExpedition.ghostExpeditionId,
									carId:             car.carId,
									consecutiveLosses: 1,
									updatedAt:         date,
								},
							});
						} catch (e) {
							console.log('[VSORG] Failed to update expedition participant score:', e);
						}
					} else {
						console.log('[VSORG] Got a GHOST_EXPEDITION result but no expedition is currently active - score not recorded.');
					}
				} else {
					// Check if this is a crown battle (opponent car holds a crown in the current area)
					let opponentCarId = body.rgResult.opponentCarId;
					let currentArea = body.rgResult.area;

					// FIX #2: `opponentCarId` is `0` for the area's "Default Boss"
					// (no player currently holds the crown there yet) in theory, but
					// live testing showed the real client actually sends a
					// synthetic boss carId in the 900-999 range instead. `0` is also
					// falsy in JS, so `if (opponentCarId && ...)` used to skip the
					// crown check entirely for that case too.
					let isDefaultBoss = (opponentCarId === 0);
					let isDummyBoss   = (opponentCarId !== undefined && opponentCarId !== null && opponentCarId >= 900 && opponentCarId <= 999);

					if (currentArea !== undefined && currentArea !== null) {
						if (isDefaultBoss || isDummyBoss) {
							crownModePlay = true;
						} else if (opponentCarId !== undefined && opponentCarId !== null) {
							let crownEntry = await prisma.carCrown.findFirst({
								where: {
									carId: opponentCarId,
									area: currentArea
								}
							});
							if (crownEntry) {
								crownModePlay = true;
							}
						}
					}

					// FIX #3: crown ownership must only ever transfer to the winner
					// of a Crown Battle, never on a loss, and never for a Normal
					// Ghost Battle. This used to happen unconditionally inside
					// saveCrownGhostTrail() (called later, from register_ghost_trail)
					// any time a battle was classified as a Crown Battle - win OR
					// lose - which is why the crown always ended up on whoever just
					// played it. The transfer now happens here, gated on the actual
					// win/lose result.
					if (crownModePlay && currentArea !== undefined && currentArea !== null) {
						// NOTE: `result` on GhostBattleResult is the win/lose code
						// sent by the client for THIS race. Positive/`1` is used
						// elsewhere in this codebase to represent a win from the
						// active player's perspective. If your client build reports
						// a different convention, check the value logged below
						// against a known win and a known loss and adjust the
						// comparison.
						let rgResultValue = body.rgResult.result;
						console.log(`[CROWN_SYSTEM] Crown battle finished. rgResult.result=${rgResultValue} (verify this matches a WIN before trusting the transfer below)`);

						let isWin = (rgResultValue !== undefined && rgResultValue !== null && rgResultValue > 0);

						if (isWin && car) {
							try {
								await prisma.carCrown.upsert({
									where: { area: currentArea },
									update: {
										carId: car.carId,
										tunePower: car.tunePower,
										tuneHandling: car.tuneHandling,
										playedAt: Math.floor(Date.now() / 1000),
									},
									create: {
										carId: car.carId,
										area: currentArea,
										tunePower: car.tunePower,
										tuneHandling: car.tuneHandling,
										playedAt: Math.floor(Date.now() / 1000),
									}
								});
								console.log(`[CROWN_SYSTEM] Car ${car.carId} won the crown for area ${currentArea}`);
							} catch (e) {
								console.log('[CROWN_SYSTEM] Failed to transfer crown:', e);
							}
						} else {
							console.log(`[CROWN_SYSTEM] Crown battle lost (or result unknown) - crown NOT transferred for area ${currentArea}`);
						}
					}
				}
			}

			// Switch on the gamemode
			switch (body.gameMode) 
			{
				// Save Story Result
				case wm.wm5.protobuf.GameMode.MODE_STORY:
				{
					// Calling save story result function (BASE_PATH/src/util/games/story.ts)
					await story.saveStoryResult(body, car); 

					// Break the switch case
					break;
				}

				// Save Time Attack Result
				case wm.wm5.protobuf.GameMode.MODE_TIME_ATTACK:
				{
					// Calling save time attack result function (BASE_PATH/src/util/games/time_attack.ts)
					await time_attack.saveTimeAttackResult(body);

					// Break the switch case
					break;
				}

				// Save Ghost Battle Result
				case wm.wm5.protobuf.GameMode.MODE_GHOST_BATTLE:
				{
					// Break the switch case
					break;
				}

				// Save Versus Battle Result
				case wm.wm5.protobuf.GameMode.MODE_VS_BATTLE:
				{
					// Calling save vs battle result function (BASE_PATH/src/util/games/versus.ts)
					await versus.saveVersusBattleResult(body, car); 

					// Break the switch case
					break;
				}
			}

			// Get car item
			// Car item reward from the game is available
			if(body.earnedItems.length !== 0)
			{
				console.log('Car Item reward available, continuing ...');
				for(let i=0; i<body.earnedItems.length; i++){
					await prisma.carItem.create({
						data: {
							carId: body.carId,
							category: body.earnedItems[i].category,
							itemId: body.earnedItems[i].itemId,
							amount: 1
						}
					});
				}
			}

			// FIX: same "Discarded Card" persistence fix as update_car - this
			// request also carries an up-to-date hp600Count from the client and
			// it was never being saved.
			if (car && body.hp600Count !== undefined && body.hp600Count !== null) {
				await prisma.user.update({
					where: { id: car.userId },
					data: { hp600Count: body.hp600Count }
				});
			}
			
			// Check region id is 0
			if(body.car!.regionId! === 0)
			{
				let randomRegionId = Math.floor(Math.random() * 47) + 1;
				body.car!.regionId = randomRegionId;
			}

			// Check playet at timestamp
			let timestamps = 0;
			if(body.car?.lastPlayedAt !== undefined && body.car?.lastPlayedAt !== null)
			{
				if(body.car.lastPlayedAt !== 0)
				{
					timestamps = body.car.lastPlayedAt;
				}
				else
				{
					timestamps = Math.floor(new Date().getTime() / 1000);
				}
			}

			// Update car
			await prisma.car.update({
				where: {
					carId: body.carId,
				},
				data: {
					aura: body.car!.aura!,
					auraMotif: body.car!.auraMotif!,
					odometer: body.odometer,
					playCount: body.playCount,
					level: body.car!.level!,
					title: body.car!.title!,
					tunePower: body.car!.tunePower!,
					tuneHandling: body.car!.tuneHandling!,
					lastPlayedAt: timestamps,
					regionId: body.car!.regionId!,
					teamSticker: body.car!.teamSticker!,
				}
			})

			// Update the car settings
			await prisma.carSettings.update({
				where: {
					dbId: car?.carSettingsDbId,
				},
				data: {
					...body.setting,
					nameplateFrame: body.setting?.nameplateFrame || 0,
					nameplateFrameColor: body.setting?.nameplateFrameColor || 0
				}
			});

			// Every n*100 play give reward
			// Check this feature config
			let giveMeterReward = Config.getConfig().gameOptions.giveMeterReward; 

			// Check if this feature activated and check if user's play count is n*100 play
			if(giveMeterReward === 1 && body.playCount % 100 === 0 &&  body.playCount !== 0)
			{
				// Calling give meter reward function (BASE_PATH/src/util/meter_reward.ts)
				await meter_reward.giveMeterRewards(body);
			}

				// --- Maxi Gold ---
				if (body.earnedMaxiGold !== null && body.earnedMaxiGold !== undefined && body.earnedMaxiGold > 0)
				{
					console.log(`Maxi Gold earned: ${body.earnedMaxiGold}, new balance: ${body.maxiGold}`);

					// Update car's total maxi gold and current coin balance
					await prisma.car.update({
						where: { carId: body.carId },
						data: {
							totalMaxiGold: { increment: body.earnedMaxiGold },
							maxiCoin: body.maxiGold ?? 0,
						}
					});
				}

				// --- Shop Grade, Shop Point & Trophy ---
				let shopGrade = body.rgResult?.shopGrade;
				let shopPoint = body.rgResult?.shopPoint;
				let rgWinCount = body.rgResult?.rgWinCount;

				if (shopGrade !== null && shopGrade !== undefined)
				{
					console.log(`Updating Shop Grade: ${shopGrade}, Shop Point: ${shopPoint}, Win Count: ${rgWinCount}`);
					await prisma.car.update({
						where: { carId: body.carId },
						data: {
							shopGrade: shopGrade,
							shopPoint: shopPoint ?? 0,
							...(rgWinCount !== null && rgWinCount !== undefined ? { rgWinCount: rgWinCount } : {})
						}
					});
				}

			// Update user
			let user = await prisma.user.findFirst({
				where: {
					id: body.car!.userId!
				}
			});

			// User object exists
			if (user)
			{
				// Get user tutorials
				let storedTutorials = user?.confirmedTutorials;

				// Update any seen tutorials
				for(let i=0; i<body.confirmedTutorials.length; i++)
				{
					// Get the index of the selected tutorial
					let indexTutoral = storedTutorials.indexOf(body.confirmedTutorials[i]);

					// Only splice array when item is found
					if (indexTutoral > -1) 
					{ 
						storedTutorials.splice(indexTutoral, 1); // 2nd parameter means remove one item only
					}

					// Add it back to the front
					storedTutorials.unshift(body.confirmedTutorials[i]);
				}


				// Get the order of the user's cars
				let carOrder = user?.carOrder;

				// Get the index of the selected car
				let index = carOrder.indexOf(body.carId);

				// Only splice array when item is found
				if (index > -1) 
				{ 
					carOrder.splice(index, 1); // 2nd parameter means remove one item only
				}

				// Add it back to the front
				carOrder.unshift(body.carId);

				// Otherwise, just ignore it

				// Update the values
				await prisma.user.update({
					where: {
						id: body.car!.userId!
					},
					data: {
						confirmedTutorials: storedTutorials, 
						carOrder: carOrder,
						// Save Maxi Gold balance and lifetime earned to user
						...(body.earnedMaxiGold !== null && body.earnedMaxiGold !== undefined && body.earnedMaxiGold > 0 ? {
							maxiGold: body.maxiGold ?? 0,
							earnedMaxiGold: { increment: body.earnedMaxiGold },
						} : {})
					}
				});
			}

			// Response data
			let msg;

			// Normal Ghost Battle mode game mode is completed
			if(ghostModePlay === true && competitionModePlay === false &&
				updateNewTrail === true && crownModePlay === false && expeditionModePlay === false)
			{
				console.log('Normal Ghost Battle Session Found');

				msg = {
					error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,

					// Set session for saving ghost trail Normal Ghost Battle Mode
					ghostSessionId: Math.floor(Math.random() * 50) + 1 
				}
			}
			// Crown Ghost Battle mode game mode is completed
			else if(ghostModePlay === true && competitionModePlay === false && 
					updateNewTrail === true && crownModePlay === true)
			{
				console.log('Crown Ghost Battle Session Found');

				msg = {
					error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,

					// Set session for saving ghost trail Crown Ghost Battle Mode
					ghostSessionId: Math.floor(Math.random() * 50) + 51 
				}
			}
			// OCM Battle game mode is completed
			else if(ghostModePlay === true && competitionModePlay === true && 
					updateNewTrail === true && crownModePlay === false)
			{ 
				console.log('OCM Ghost Battle Session Found');

				msg = {
					error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,

					// Set session for saving ghost trail OCM Ghost Battle Mode
					ghostSessionId: Math.floor(Math.random() * 100) + 101 
				}
			}
			// VSORG (Ghost Expedition) battle is completed. Score/participant
			// tracking already happened above; the driving trail from this race
			// is saved through the same path as a Normal Ghost Battle (session
			// 1-50) since there's no dedicated expedition trail table.
			else if(ghostModePlay === true && expeditionModePlay === true &&
					updateNewTrail === true)
			{
				console.log('Ghost Expedition (VSORG) Battle Session Found');

				msg = {
					error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
					ghostSessionId: Math.floor(Math.random() * 50) + 1
				}
			}
			// Story mode or TA mode is completed or Losing to Crown Battle
			else
			{ 
				msg = {
					error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS

					// No session for saving ghost trail (not playing Ghost Battle Mode / Retiring)
				}
			}
			
				// --- Shop Grade Unlock Screen Trigger ---
				// If shop grade was updated, we can simulate an "earned item" in the response
				// to trigger the unlock screen in the game client.
				if (shopGrade !== null && shopGrade !== undefined) {
					// Check for items that were just unlocked at this grade
					const { shopItems } = require("./util/shop_items");
					let newlyUnlocked = shopItems.filter((i: any) => i.shopGrade === shopGrade);
					
					if (newlyUnlocked.length > 0) {
						// Add to earnedItems in the response if the proto supports it
						// Note: SaveGameResultResponse usually doesn't have earnedItems, 
						// the game client handles it based on updated shopGrade in LoadUser on next boot,
						// or via specific flags.
						console.log(`User reached Shop Grade ${shopGrade}, unlocked ${newlyUnlocked.length} items.`);
					}
				}

				// Encode the response
				let message = wm.wm5.protobuf.SaveGameResultResponse.encode(msg);
	
	            // Send the response to the client
	            common.sendResponse(message, res);
		})
		

		// Load user's car game data
		app.post('/method/load_game_history', async (req, res) => {
			
			// Get the request content
			let body = wm.wm5.protobuf.LoadGameHistoryRequest.decode(req.body);

			// Empty list of time attack records for the player's car
			let ta_records : wm.wm5.protobuf.LoadGameHistoryResponse.TimeAttackRecord[] = [];

			// Get the car info
			let car = await prisma.car.findFirst({
				where: {
					carId: body.carId
				},
				include:{
					gtWing: true,
					lastPlayedPlace: true
				}
			});

			// Get the car's time attack records
			let records = await prisma.timeAttackRecord.findMany({
				where: {
					carId: body.carId
				}
			});

			// Loop over all of the records
			for(let record of records)
			{
				// This code could probably be done with less DB calls in the future

				// Calculate the total rank, total participants for the record
				let wholeData = await prisma.timeAttackRecord.findMany({
					where: {
						course: record.course
					}, 
					orderBy: {
						time: 'asc'
					}
				});

				// Get the overall number of participants
				let wholeParticipants = wholeData.length;

				// Whole rank (default: 1)
				let wholeRank = 1;

				// Loop over all of the participants
				for(let row of wholeData)
				{
					// If the car ID does not match
					if (row.carId !== body.carId)
					{
						// Increment whole rank
						wholeRank++; 
					}
					else // Model ID matches
					{
						// Break the loop
						break;
					}
				}

				// Calculate the model rank, model participants for the record
				let modelData = await prisma.timeAttackRecord.findMany({
					where: {
						course: record.course, 
						model: record.model
					}, 
					orderBy: {
						time: 'asc'
					}
				});

				// Get the overall number of participants (with the same car model)
				let modelParticipants = modelData.length;

				// Model rank (default: 1)
				let modelRank = 1;

				// Loop over all of the participants
				for(let row of modelData)
				{
					// If the car ID does not match
					if (row.carId !== body.carId)
					{
						// Increment whole rank
						modelRank++; 
					}
					else // Model ID matches
					{
						// Break the loop
						break;
					}
				}

				// Generate the time attack record object and add it to the list
				ta_records.push(wm.wm5.protobuf.LoadGameHistoryResponse.TimeAttackRecord.create({
					course: record.course, 
					time: record.time, 
					tunePower: record.tunePower,
					tuneHandling: record.tuneHandling,
					wholeParticipants: wholeParticipants, 
					wholeRank: wholeRank, 
					modelParticipants: modelParticipants, 
					modelRank: modelRank
				}));
			}

			// Get current date
            let date = Math.floor(new Date().getTime() / 1000);
			
			// Response data
			let msg = {
                error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
				taRecords: ta_records,
				taRankingUpdatedAt: date,
				ghostHistory: [],
				ghostBattleCount: car!.rgPlayCount,
				ghostBattleWinCount: car!.rgWinCount,
				stampSheetCount: 0, 
				stampSheet: []
            }

			// Encode the response
            let message = wm.wm5.protobuf.LoadGameHistoryResponse.encode(msg);
            
			// Send the response to the client
            common.sendResponse(message, res);
        })


		// Save Charge
		app.post('/method/save_charge', (req, res) => {

			// Response data
            let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
			};

			// Encode the response
			let message = wm.wm5.protobuf.SaveChargeResponse.encode(msg);
			
			// Send the response to the client
            common.sendResponse(message, res);
        })
    }
}