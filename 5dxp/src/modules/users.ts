import { Application } from "express";
import { Config } from "../config";
import { Module } from "../module";
import { prisma } from "..";

// Import Proto
import * as wm from "../wmmt/wm5.proto";

// Import Util
import * as common from "./util/common";

// Sentinel UserItem category for a Full-Tune Ticket. This is intentionally
// outside the real WMMT ItemCategory range (see wm5.proto) since UserItem
// is a server-internal bookkeeping table not read by the game client
// directly - this id just needs to be unique and stable so we can tell
// full-tune-ticket rows apart from anything else that might use this
// table in the future.
export const FULL_TUNE_TICKET_CATEGORY = 9001;



export default class UserModule extends Module {
    register(app: Application): void {

        // Load user data when entering the game or after tapping the bannapass card
		app.post('/method/load_user', async (req, res) => {
		    console.log(`User IP Address: ${req.ip}`); 
			
            // Get the request body for the load user request
			let body = wm.wm5.protobuf.LoadUserRequest.decode(req.body);

			// Trim Mojibake (see common.sanitizeCardChipId for why this is
			// done this way and not with a literal string match - the same
			// physical card can get decoded with a slightly different
			// mojibake byte sequence between requests, and matching one
			// exact literal silently does nothing on a mismatch, which lets
			// the same card look like two different users)
			body.cardChipId = common.sanitizeCardChipId(body.cardChipId);

            // Get the user from the database
			let user = await prisma.user.findFirst({
				where: {
					chipId: body.cardChipId,
					accessCode: body.accessCode
				},
				include: {
					cars: {
						include:{
							state: true,
							setting: true,
							gtWing: true
						}
					}
				}
			});

			// No user returned
			if (!user) 
			{
				console.log('no such user');

				let msg = {
					error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
					numOfOwnedCars: Number(0),
					cars: [],

					shopPoint: Number(0),
					shopGrade: Number(1),
					maxiGold: Number(0),
					totalMaxiGold: Number(0),
					carCoupon: Number(0),
					hp600Count: Number(0),
					tutorials: Number(0),
					membership: Number(0),
					transferred: false,
					transferState: wm.wm5.protobuf.TransferState.NOT_REGISTERED,
				};

				if (!body.cardChipId || !body.accessCode) 
				{
					let msg = {
						error: wm.wm5.protobuf.ErrorCode.ERR_ID_BANNED,
						numOfOwnedCars: Number(0),

							shopPoint: Number(0),
							shopGrade: Number(1),
						maxiGold: Number(0),
						totalMaxiGold: Number(0),
						carCoupon: Number(0),
						hp600Count: Number(0),
						tutorials: Number(0),
						membership: Number(0),
						transferred: false,
						transferState: wm.wm5.protobuf.TransferState.NOT_REGISTERED,
					}

					// Encode the response
					let message = wm.wm5.protobuf.LoadUserResponse.encode(msg);

					// Send the response to the client
					common.sendResponse(message, res);

					return;
				}

				// Check if new card registration is allowed or not
				let newCardsBanned = Config.getConfig().gameOptions.newCardsBanned;

				// New card registration is allowed
				if (newCardsBanned === 0)
				{
					// FIX: race condition. The game can send more than one
					// load_user request for the same brand-new card back-to-back.
					// Since `chipId` is @unique, whichever request loses the race
					// throws a unique-constraint error (P2002) here, which was
					// previously unhandled - this could hang the request and lead
					// to later requests referencing a user id that was never
					// actually returned, crashing the whole server further down
					// the line (e.g. update_user_lock).
					//
					// If creation fails specifically because the row already
					// exists (the other concurrent request won), just fetch that
					// row instead of throwing - it's the same user, and we must
					// not grant a second batch of Full-Tune Tickets for it.
					let user;
					let justCreated = false;

					try {
						user = await prisma.user.create({
							data: {
								chipId: body.cardChipId,
								accessCode: body.accessCode,
								tutorials: Number(0)
							}
						});
						justCreated = true;
						console.log('user made');
					} catch (e: any) {
						if (e && e.code === 'P2002') {
							console.log('[LOAD_USER] Lost the race to create this user (another concurrent request created it first) - loading the existing row instead.');
							user = await prisma.user.findFirst({
								where: {
									chipId: body.cardChipId,
									accessCode: body.accessCode
								}
							});
						} else {
							throw e;
						}
					}

					if (!user)
					{
						msg.error = wm.wm5.protobuf.ErrorCode.ERR_REQUEST;
					}
					else if (justCreated)
					{
						let ftTicketGrant = Config.getConfig().gameOptions.grantFullTuneTicketToNewUsers;

						// Grant Full-Tune Tickets to the new user, one UserItem row
						// per ticket (consistent with how car item grants work
						// elsewhere in this codebase). The old code used
						// `wm.wm5.protobuf.ItemCategory.CAT_CAR_TICKET`, which does
						// not exist anywhere in the wm5 proto (it would not have
						// compiled), which is why this whole block was commented
						// out. `UserItem` is not read/written by any other part of
						// this codebase, so we can safely use a sentinel category
						// id to mark these rows as full-tune tickets without
						// colliding with any real item type.
						if (ftTicketGrant > 0)
						{
							console.log(`Granting Full-Tune Ticket x${ftTicketGrant} to new user...`);

							for (let i=0; i<ftTicketGrant; i++)
							{
								await prisma.userItem.create({
									data: {
										userId: user.id,
										category: FULL_TUNE_TICKET_CATEGORY,
										itemId: 1,
										type: 0,
										earnedAt: Math.floor(Date.now() / 1000)
									}
								});
							}

							console.log('Done!');
						}
					}
				}
				// New card registration is not allowed / closed
				else
				{
					console.log('New card / user registration is closed');
					
					msg.error = wm.wm5.protobuf.ErrorCode.ERR_REQUEST;
				}

				// Encode the response
				let message = wm.wm5.protobuf.LoadUserResponse.encode(msg);

				// Send the response to the client
				common.sendResponse(message, res);

				return;
			}

			// If the car order array has not been created
			if (user.carOrder.length > 0)
			{
				// Sort the player's car list using the car order property
				user.cars = user.cars.sort(function(a, b){

					// User, and both car IDs exist
					if (user)
					{
						// Compare both values using the car order array
						let compare: number = user?.carOrder.indexOf(a!.carId) - user?.carOrder.indexOf(b!.carId);

						// Return the comparison
						return compare;
					}
					else // Car IDs not present in car order list
					{
						throw Error("UserNotFoundException");
					}
				});
			}
			else // Car order undefined
			{
				// We will define it here
				let carOrder : number[] = [];

				// Loop over all of the user cars
				for(let car of user.cars)
				{
					// Add the car id to the list
					carOrder.push(car.carId);
				}

				// Update the car id property for the user
				await prisma.user.update({
					where: {
						id: user.id
					}, 
					data: {
						carOrder: carOrder
					}
				})
			}

			// Get user accepted tutorial
			let userTutorials = 0;
			for(let i=0; i<user.confirmedTutorials.length; i++)
			{
				userTutorials += user.confirmedTutorials[i];
			}

			// Get the states of the user's cars
			let carStates = user.cars.map(e => e.state);
			const teamCar = user.cars.find(car => car.teamId !== null && car.teamId !== undefined);

			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,

				// User Bannapassport
				banapassportAmId: 1,
				bnidLevel: 1,
				userId: user.id,
				
					// Shop Grade
					shopGrade: user.cars.length > 0 ? user.cars[0].shopGrade : 0,
					unlockAt: user.unlockAt || 0,

				// Maxi Gold
				maxiGold: user.maxiGold,
				totalMaxiGold: user.maxiGold,

				// 5 cars in-game, 200 cars on terminal
				numOfOwnedCars: user.cars.length,
				cars: user.cars.slice(0, body.maxCars),
				carStates,

				// FIX: this was hardcoded to CAR_COUPON_HP600 unconditionally on
				// EVERY load_user response - regardless of whether the user
				// actually had a Discarded Card bonus available, which caused
				// the game to keep offering/granting a Discarded Card car every
				// single time. Base it on the actual persisted hp600Count
				// instead, so the coupon is only offered when the user
				// genuinely has one to redeem.
				carCoupon: user.hp600Count > 0
					? wm.wm5.protobuf.CarCreationCoupon.CAR_COUPON_HP600
					: wm.wm5.protobuf.CarCreationCoupon.CAR_COUPON_NONE,
				hp600Count: user.hp600Count, // Discarded Card

				// Accepted Tutorials
				tutorials: userTutorials,

				// Car Campaign
				carCampaignUserState: wm.wm5.protobuf.CarCampaignUserState.CAR_CAMPAIGN_NOT_ACCEPTED,

				// Competition (OCM)
				competitionUserState: wm.wm5.protobuf.GhostCompetitionParticipantState.COMPETITION_NOT_PARTICIPATED,

					// Team (loaded from persisted car data)
					teamId: teamCar?.teamId ?? null,
					teamName: teamCar?.teamName ?? null,
					teamStickerFont: teamCar?.teamStickerFont ?? null,

				// Maxi.Net
				membership: 0,

				// Card Transfer(?)
				transferred: false,
				transferState: wm.wm5.protobuf.TransferState.NOT_REGISTERED,

				// etc
				banacoinAvailable: true,
				copiedCar: null,
				wasCreatedToday: false,
				participatedInInviteFriendCampaign: false
			}

            // Response data if user is banned
			if (user.userBanned) 
			{
				msg.error = wm.wm5.protobuf.ErrorCode.ERR_ID_BANNED;
			}

            // Encode the response
			let message = wm.wm5.protobuf.LoadUserResponse.encode(msg);

            // Send the response to the client
            common.sendResponse(message, res);
		})


        // Create User Request
        app.post('/method/create_user', async (req, res) => {

			// This request is sent by the terminal when you
			// select 'yes' to register on the starting menu
			// if you have not created your account yet.

			// However, we don't really need to process it as 
			// the load_user command already creates the user.
			// we do, however need to send a valid response 
			// otherwise the terminal crashes.

			// Get the request body for the create user request
			let body = wm.wm5.protobuf.CreateUserRequest.decode(req.body);

			// Get the user info via the card chip id
			let user = await prisma.user.findFirst({
				where: {
					chipId: body.cardChipId,
					accessCode: body.accessCode
				}
			});

			// Message object
			let msg;

			// User exists
			if (user)
			{
                msg = {
                    // Success error message
                    error : wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,

                    // User's user id
                    userId : user?.id
                }
			}
			else // User does not exist
			{
                msg = {
                    // User not found error message
                    error : wm.wm5.protobuf.ErrorCode.ERR_NOT_FOUND, 

                    // No user id
                    userId : 0
                }
			}

			// Generate the response for the create user request
			let message = wm.wm5.protobuf.CreateUserResponse.encode(msg);

            // Send response to client
            common.sendResponse(message, res);
		});


        // Load Drive Information
        app.post('/method/load_drive_information', async (req, res) => {

            // Get the request body for the load drive information request
			let body = wm.wm5.protobuf.LoadDriveInformationRequest.decode(req.body);

            // TODO: Add notices to config
			let notice = (Config.getConfig().notices || []);

            // Create the notice window objects
			let noticeWindows = notice.map(a => wm.wm5.protobuf.NoticeEntry.NOTICE_TEAM_JOINED);

            // Response data
            let msg = {
                error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,	
				noticeWindow: noticeWindows,
				noticeWindowMessage: notice,
				transferNotice: {
					needToSeeTransferred: false,
					needToRenameCar: false,
					needToRenameTeam: false
				},
				restrictedModels: [],
				announceFeature: false,
				announceMobile: false,
				numOfVsContinueTickets: 0
            }

            // Encode the response
            let message = wm.wm5.protobuf.LoadDriveInformationResponse.encode(msg);
            
            // Send the response to the client
            common.sendResponse(message, res);
        })


		// Start Transfer
		app.post('/method/start_transfer', async (req, res) => {

			// Get the request body
            let body = wm.wm5.protobuf.StartTransferRequest.decode(req.body)

			// TODO: Make this feature working properly
			// This is literally just bare-bones so the shit boots

			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
				userId: 0
			}

			// Encode the response
			let message = wm.wm5.protobuf.StartTransferResponse.encode(msg);

			// Send the response to the client
            common.sendResponse(message, res);
		})
		

			// Update User Lock
			app.post('/method/update_user_lock', async (req, res) => {
	
				// Get the request body
	            let body = wm.wm5.protobuf.UpdateUserLockRequest.decode(req.body)
	
				// Update user's lock status (unlockAt timestamp)
				if (body.unlockAt !== undefined) {
					// FIX: prisma.user.update() throws (P2025) if the given userId
					// doesn't exist, and that was unhandled here - it could
					// propagate as an unhandled rejection and take the whole Node
					// process down. A single bad or stale userId from the client
					// must never be able to kill the entire server for every
					// other connected player.
					try {
						await prisma.user.update({
							where: { id: body.userId },
							data: { unlockAt: body.unlockAt }
						});
						console.log(`User ${body.userId} unlockAt updated to ${body.unlockAt}`);
					} catch (e: any) {
						if (e && e.code === 'P2025') {
							console.log(`[UPDATE_USER_LOCK] Ignoring update for unknown userId ${body.userId} (record not found) instead of crashing.`);
						} else {
							throw e;
						}
					}
				}
	
			// Response data
			let msg = {
				error: wm.wm5.protobuf.ErrorCode.ERR_SUCCESS,
			}
	
				// Encode the response
				let message = wm.wm5.protobuf.UpdateUserLockResponse.encode(msg);
	
				// Send the response to the client
	            common.sendResponse(message, res);
			})
	}
}
