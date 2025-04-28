const express = require('express');
const router = express.Router();
const Event = require('../models/Event');
const jwt = require('jsonwebtoken');
const twilio = require('twilio');

// Initialize Twilio client
const twilioClient = twilio(
    process.env.TWILIO_ACCOUNT_SID,
    process.env.TWILIO_AUTH_TOKEN
);

// Middleware to protect routes
const protect = async (req, res, next) => {
    try {
        // Get token from header
        const token = req.headers.authorization?.split(' ')[1];
        
        if (!token) {
            return res.status(401).json({ message: 'Not authorized' });
        }

        // Verify token
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = { id: decoded.id };
        next();
    } catch (error) {
        res.status(401).json({ message: 'Not authorized' });
    }
};

// Function to send SMS using Twilio
const sendSMSInvite = async (phone, eventName, eventDate) => {
    try {
        const message = await twilioClient.messages.create({
            body: `You're invited to ${eventName} on ${new Date(eventDate).toLocaleDateString()}. Please RSVP.`,
            from: process.env.TWILIO_PHONE_NUMBER,
            to: `+91${phone}`
        });
        return message;
    } catch (error) {
        console.error('Twilio SMS error:', error);
        throw error;
    }
};

// Create event
router.post('/', protect, async (req, res) => {
    try {
        const event = await Event.create({
            ...req.body,
            createdBy: req.user.id
        });

        res.status(201).json(event);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// Get all events (with filters)
router.get('/', protect, async (req, res) => {
    try {
        const { filter } = req.query;
        const now = new Date();
        
        let query = { createdBy: req.user.id };
        
        if (filter === 'upcoming') {
            query.date = { $gte: now };
        } else if (filter === 'past') {
            query.date = { $lt: now };
        }

        const events = await Event.find(query).sort({ date: filter === 'past' ? -1 : 1 });
        res.json(events);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// Get invited events
router.get('/invited', protect, async (req, res) => {
    try {
        const events = await Event.find({
            invitedUsers: req.user.id
        }).sort({ date: 1 });
        res.json(events);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// Get single event
router.get('/:id', protect, async (req, res) => {
    try {
        const event = await Event.findById(req.params.id);
        if (!event) {
            return res.status(404).json({ message: 'Event not found' });
        }
        res.json(event);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// Update event
router.put('/:id', protect, async (req, res) => {
    try {
        const event = await Event.findById(req.params.id);
        
        if (!event) {
            return res.status(404).json({ message: 'Event not found' });
        }

        if (event.createdBy.toString() !== req.user.id) {
            return res.status(401).json({ message: 'Not authorized' });
        }

        const updatedEvent = await Event.findByIdAndUpdate(
            req.params.id,
            req.body,
            { new: true, runValidators: true }
        );

        res.json(updatedEvent);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// Delete event
router.delete('/:id', protect, async (req, res) => {
    try {
        const event = await Event.findById(req.params.id);
        
        if (!event) {
            return res.status(404).json({ message: 'Event not found' });
        }

        if (event.createdBy.toString() !== req.user.id) {
            return res.status(401).json({ message: 'Not authorized' });
        }

        await Event.findByIdAndDelete(req.params.id);
        res.json({ message: 'Event removed' });
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// Invite route (with Twilio SMS)
router.post('/:id/invite', protect, async (req, res) => {
    try {
        const event = await Event.findById(req.params.id);
        
        if (!event) {
            return res.status(404).json({ message: 'Event not found' });
        }

        if (event.createdBy.toString() !== req.user.id) {
            return res.status(401).json({ message: 'Not authorized' });
        }

        const { invitees } = req.body;
        
        // Validate invitees
        if (!invitees || !Array.isArray(invitees) || invitees.length === 0) {
            return res.status(400).json({ message: 'Please provide at least one invitee' });
        }

        // Validate invitee data
        for (const invitee of invitees) {
            if (!invitee.name || !invitee.phone) {
                return res.status(400).json({ message: 'Each invitee must have a name and phone number' });
            }
            if (!/^\d{10}$/.test(invitee.phone)) {
                return res.status(400).json({ message: 'Phone numbers must be 10 digits' });
            }
        }

        // Check if adding these invitees would exceed capacity
        const currentInviteeCount = event.invitedUsers ? event.invitedUsers.length : 0;
        if (currentInviteeCount + invitees.length > event.capacity) {
            return res.status(400).json({ 
                message: `Cannot add ${invitees.length} invitees. Would exceed event capacity of ${event.capacity}`
            });
        }

        // Initialize invitedUsers array if it doesn't exist
        if (!event.invitedUsers) {
            event.invitedUsers = [];
        }

        // Add new invitees and send SMS
        for (const invitee of invitees) {
            // Check if phone number already exists
            const exists = event.invitedUsers.some(existing => existing.phone === invitee.phone);
            if (!exists) {
                event.invitedUsers.push({
                    name: invitee.name,
                    phone: invitee.phone
                });

                // Send SMS using Twilio
                try {
                    await sendSMSInvite(invitee.phone, event.name, event.date);
                } catch (error) {
                    console.error(`Failed to send SMS to ${invitee.phone}:`, error);
                    // Continue with other invitees even if SMS fails
                }
            }
        }

        await event.save();

        res.json({ 
            message: 'Invitations sent successfully', 
            invitedCount: event.invitedUsers.length
        });
    } catch (error) {
        console.error('Invitation error:', error);
        res.status(400).json({ message: error.message || 'Failed to add invitations' });
    }
});

module.exports = router; 