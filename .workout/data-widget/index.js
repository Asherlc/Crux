import { getSportData } from '@zos/app-access';
import { climbPage } from '../../common/climb-page.js';
import { createNativeWorkout } from '../../common/native-workout.js';

DataWidget(climbPage(createNativeWorkout(getSportData)));
