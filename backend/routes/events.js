const express = require('express');
const router = express.Router();
const Event = require('../models/Event');
const jwt = require('jsonwebtoken');
const twilio = require('twilio');

// Base URL for RSVP links with your actual IP address
const BASE_URL = process.env.BASE_URL || 'http://192.168.120.147:5000';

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
const sendSMSInvite = async (phone, eventName, eventDate, eventLocation, eventDescription, eventId) => {
    try {
        const message = await twilioClient.messages.create({
            body: `You're invited to ${eventName}!\n\nDate: ${new Date(eventDate).toLocaleDateString()}\nLocation: ${eventLocation}\n\n${eventDescription}\n\nTo RSVP, please click:\nYes: ${BASE_URL}/api/events/${eventId}/rsvp?phone=${phone}&response=yes\nNo: ${BASE_URL}/api/events/${eventId}/rsvp?phone=${phone}&response=no`,
            from: process.env.TWILIO_PHONE_NUMBER,
            to: `+91${phone}`
        });
        return message;
    } catch (error) {
        console.error('Twilio SMS error:', error);
        throw error;
    }
};

// Test SMS route
router.get('/test-sms', async (req, res) => {
    try {
        const testPhone = req.query.phone || '1234567890'; // Default test number
        const message = await twilioClient.messages.create({
            body: 'This is a test message from Eventia! 🎉',
            from: process.env.TWILIO_PHONE_NUMBER,
            to: `+91${testPhone}`
        });
        
        res.json({ 
            success: true, 
            message: 'Test SMS sent successfully',
            sid: message.sid
        });
    } catch (error) {
        console.error('Test SMS error:', error);
        res.status(500).json({ 
            success: false, 
            message: 'Failed to send test SMS',
            error: error.message
        });
    }
});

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
        const { filter } = req.query;
        const now = new Date();
        
        let query = {
            'invitedUsers': { $elemMatch: { $eq: req.user.id } },
            'createdBy': { $ne: req.user.id }
        };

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
                    phone: invitee.phone,
                    rsvp: 'pending'
                });

                // Send SMS using Twilio
                try {
                    await sendSMSInvite(
                        invitee.phone,
                        event.title,
                        event.date,
                        event.location,
                        event.description,
                        event._id
                    );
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

// Remove invitee from event
router.delete('/:id/invitees/:phone', protect, async (req, res) => {
    try {
        const event = await Event.findById(req.params.id);
        
        if (!event) {
            return res.status(404).json({ message: 'Event not found' });
        }

        if (event.createdBy.toString() !== req.user.id) {
            return res.status(401).json({ message: 'Not authorized' });
        }

        // Remove the invitee with the matching phone number
        event.invitedUsers = event.invitedUsers.filter(
            invitee => invitee.phone !== req.params.phone
        );

        await event.save();
        res.json({ message: 'Invitee removed successfully' });
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
});

// Modify RSVP route to handle GET requests with query parameters
router.get('/:id/rsvp', async (req, res) => {
    try {
        const { phone, response } = req.query;
        
        if (!phone || !response || !['yes', 'no'].includes(response.toLowerCase())) {
            return res.status(400).send('<h1>Invalid RSVP data</h1>');
        }

        const event = await Event.findById(req.params.id);
        if (!event) {
            return res.status(404).send('<h1>Event not found</h1>');
        }

        const invitee = event.invitedUsers.find(inv => inv.phone === phone);
        if (!invitee) {
            return res.status(404).send('<h1>Invitee not found</h1>');
        }

        invitee.rsvp = response.toLowerCase();
        await event.save();

        // Send a confirmation SMS
        try {
            await twilioClient.messages.create({
                body: `Thank you for your RSVP! Your response (${response.toUpperCase()}) has been recorded for: ${event.title}`,
                from: process.env.TWILIO_PHONE_NUMBER,
                to: `+91${phone}`
            });
        } catch (error) {
            console.error('Failed to send confirmation SMS:', error);
        }

        // Return a nice HTML response
        res.send(`
            <html>
                <head>
                    <title>RSVP Confirmation</title>
                    <style>
                        body {
                            font-family: Arial, sans-serif;
                            display: flex;
                            justify-content: center;
                            align-items: center;
                            height: 100vh;
                            margin: 0;
                            background-color: #f5f5f5;
                        }
                        .container {
                            text-align: center;
                            padding: 2rem;
                            background: white;
                            border-radius: 10px;
                            box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                        }
                        h1 { color: #333; }
                        p { color: #666; }
                        .success { color: #28a745; }
                    </style>
                </head>
                <body>
                    <div class="container">
                        <h1>Thank You!</h1>
                        <p>Your RSVP response (<span class="success">${response.toUpperCase()}</span>) has been recorded for:</p>
                        <h2>${event.title}</h2>
                        <p>You will receive a confirmation SMS shortly.</p>
                    </div>
                </body>
            </html>
        `);
    } catch (error) {
        console.error('RSVP error:', error);
        res.status(400).send('<h1>Error processing RSVP</h1>');
    }
});

// Twilio webhook endpoint for handling SMS responses
router.post('/webhook/sms', async (req, res) => {
    try {
        // Log the entire request for debugging
        console.log('=== New Webhook Request ===');
        console.log('Time:', new Date().toISOString());
        console.log('Request Body:', JSON.stringify(req.body, null, 2));
        console.log('Request Headers:', JSON.stringify(req.headers, null, 2));
        console.log('Request Method:', req.method);
        console.log('Request URL:', req.originalUrl);
        
        // Validate required fields
        if (!req.body) {
            console.error('No request body received');
            const twiml = new twilio.twiml.MessagingResponse();
            twiml.message('Error: No request body received');
            res.type('text/xml');
            return res.send(twiml.toString());
        }

        if (!req.body.Body) {
            console.error('No Body field in request');
            const twiml = new twilio.twiml.MessagingResponse();
            twiml.message('Error: No message body received');
            res.type('text/xml');
            return res.send(twiml.toString());
        }

        if (!req.body.From) {
            console.error('No From field in request');
            const twiml = new twilio.twiml.MessagingResponse();
            twiml.message('Error: No sender phone number received');
            res.type('text/xml');
            return res.send(twiml.toString());
        }

        const twiml = new twilio.twiml.MessagingResponse();
        
        // Get the incoming message details
        const incomingMessage = req.body.Body.toLowerCase().trim();
        const senderPhone = req.body.From.replace('+91', ''); // Remove country code

        console.log('Processing message from:', senderPhone);
        console.log('Message content:', incomingMessage);
        
        // Find events where this phone number is invited
        const events = await Event.find({
            'invitedUsers.phone': senderPhone,
            'invitedUsers.rsvp': 'pending'
        });

        console.log('Found events count:', events.length);
        if (events.length > 0) {
            console.log('Event titles:', events.map(e => e.title));
            console.log('Event IDs:', events.map(e => e._id));
        } else {
            console.log('No events found for phone:', senderPhone);
            // Log all events to debug
            const allEvents = await Event.find({});
            console.log('All events in database:', allEvents.map(e => ({
                title: e.title,
                invitedUsers: e.invitedUsers
            })));
        }

        if (events.length === 0) {
            console.log('No pending events found for phone:', senderPhone);
            twiml.message('Sorry, we couldn\'t find any pending invitations for this number.');
            res.type('text/xml');
            return res.send(twiml.toString());
        }

        // Process the response
        let response = 'pending';
        if (incomingMessage === 'yes' || incomingMessage === 'y') {
            response = 'yes';
        } else if (incomingMessage === 'no' || incomingMessage === 'n') {
            response = 'no';
        }

        console.log('Processed response:', response);

        if (response !== 'pending') {
            // Update RSVP status for all pending events
            for (const event of events) {
                const invitee = event.invitedUsers.find(inv => inv.phone === senderPhone);
                if (invitee) {
                    invitee.rsvp = response;
                    await event.save();
                    console.log('Updated RSVP for event:', event.title);
                }
            }

            // Send confirmation message
            const eventNames = events.map(e => e.title).join(', ');
            const confirmationMessage = `Thank you for your RSVP! Your response has been recorded for: ${eventNames}`;
            console.log('Sending confirmation:', confirmationMessage);
            twiml.message(confirmationMessage);
        } else {
            console.log('Invalid response received');
            twiml.message('Please reply with "YES" or "NO" to confirm your attendance.');
        }

        const twimlResponse = twiml.toString();
        console.log('Sending TwiML response:', twimlResponse);
        
        res.type('text/xml');
        res.send(twimlResponse);
    } catch (error) {
        console.error('Webhook error:', error);
        console.error('Error stack:', error.stack);
        const twiml = new twilio.twiml.MessagingResponse();
        twiml.message('Sorry, there was an error processing your response. Please try again later.');
        res.type('text/xml');
        res.send(twiml.toString());
    }
});

module.exports = router; 