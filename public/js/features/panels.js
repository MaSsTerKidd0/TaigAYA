// The profile and analytics panels, created once and shared.
import { node, message } from '../core/dom.js';
import { request } from '../core/api.js';
import { handleFailure } from '../core/feedback.js';
import { createProfile } from './profile.js';
import { createAnalytics } from './analytics.js';

export const profile = createProfile({ node, request, message, handleFailure });
export const analytics = createAnalytics({ node, request, message, handleFailure });
