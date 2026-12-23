/**
 * Test setup: Hey Appu's own tests run with it in the product whatever `HEY_APPU_AVAILABLE` says; a test of the switch
 * turns it off for itself (`setHeyAppuAvailableForTests`).
 */
import { setHeyAppuAvailableForTests } from '@appubot/protocol';

setHeyAppuAvailableForTests(true);
